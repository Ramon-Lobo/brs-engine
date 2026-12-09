const { Worker } = require("worker_threads");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { Task } = scenegraph;
const { SharedObject } = core;

/**
 * The frame-cap wait used to spin (no pause at all) while a Task's fan-out slot was full and the
 * Task had not drained it yet. It now sleeps on the slot and is woken by the drain.
 */
function renderSideTask() {
    const task = new Task([], "MyTask");
    task.threadId = 1;
    task.active = true;
    task.started = true;
    task.inThread = false;
    task.ensureDirectBuffers();
    return task;
}

/** Drains (resets and notifies) the slot from another thread after `delayMs`, as a Task's tick does. */
function drainLater(buffer, delayMs) {
    const code = `
        const { workerData } = require("worker_threads");
        const view = new Int32Array(workerData.buffer, 0, 2);
        setTimeout(() => { Atomics.store(view, 1, 0); Atomics.notify(view, 1); }, workerData.delayMs);
    `;
    return new Worker(code, { eval: true, workerData: { buffer, delayMs } });
}

describe("waiting for a Task to drain its fan-out slot", () => {
    test("does not wait when the slot is free", () => {
        const task = renderSideTask();
        const t0 = performance.now();
        expect(task.waitFanoutDrain(500)).toBe(false);
        expect(performance.now() - t0).toBeLessThan(100);
    });

    test("does not wait for a Task that has no buffers", () => {
        const task = new Task([], "MyTask");
        expect(task.waitFanoutDrain(500)).toBe(false);
    });

    test("sleeps for the full time when the slot stays full", () => {
        const task = renderSideTask();
        task.fanoutBuffer.store({ id: 0, action: "set", type: "node", address: "A", key: "k", value: 1 });
        const t0 = performance.now();
        expect(task.waitFanoutDrain(60)).toBe(true);
        expect(performance.now() - t0).toBeGreaterThanOrEqual(55);
    });

    test("wakes when the Task drains the slot, long before the timeout", async () => {
        const task = renderSideTask();
        task.fanoutBuffer.store({ id: 0, action: "set", type: "node", address: "A", key: "k", value: 1 });
        const worker = drainLater(task.fanoutBuffer.getBuffer(), 40);
        await new Promise((resolve) => worker.once("online", resolve));
        const t0 = performance.now();
        const waited = task.waitFanoutDrain(5000);
        const elapsed = performance.now() - t0;
        await worker.terminate();
        expect(waited).toBe(true);
        expect(task.fanoutBuffer.getVersion()).toBe(0);
        expect(elapsed).toBeLessThan(2000);
    });

    test("the same slot is fed again right after the wake", async () => {
        const task = renderSideTask();
        const update = (value) => ({ id: 0, action: "set", type: "node", address: "A", key: "k", value });
        task.fanoutBuffer.store(update(1));
        task.fanoutQueue.push(update(2));
        expect(task.hasPendingFanout()).toBe(true);
        const worker = drainLater(task.fanoutBuffer.getBuffer(), 20);
        await new Promise((resolve) => worker.once("online", resolve));
        task.waitFanoutDrain(5000);
        await worker.terminate();
        task.flushFanout();
        expect(task.hasPendingFanout()).toBe(false);
        expect(task.fanoutBuffer.getVersion()).toBe(1);
    });
});
