const path = require("path");
const { Worker } = require("worker_threads");
const brs = require("../../packages/node/bin/brs.node");
const { BrsDevice } = brs;

/**
 * BrightScript `Sleep()` blocks the thread instead of spinning a core: the CPU a sleeping thread would otherwise
 * take from the Task hosts and the coverage task on a small runner. Timings use generous bounds.
 */
describe("Sleep", () => {
    const cpuMs = (before) => {
        const used = process.cpuUsage(before);
        return (used.user + used.system) / 1000;
    };

    test("uses almost no CPU while sleeping", () => {
        const before = process.cpuUsage();
        const start = performance.now();
        BrsDevice.sleep(200);
        const wall = performance.now() - start;
        expect(wall).toBeGreaterThanOrEqual(199.5);
        // a spin would take the whole 200 ms of CPU
        expect(cpuMs(before)).toBeLessThan(100);
    });

    test("many short sleeps stay on time and cheap", () => {
        const before = process.cpuUsage();
        const start = performance.now();
        for (let i = 0; i < 40; i++) {
            BrsDevice.sleep(1 + (i % 10));
        }
        const wall = performance.now() - start;
        const requested = 40 + 4 * 45;
        expect(wall).toBeGreaterThanOrEqual(requested - 0.5);
        expect(wall).toBeLessThan(requested + 40 * 3);
        expect(cpuMs(before)).toBeLessThan(wall * 0.8);
    });

    test("never returns early and is not late by more than a few ms", () => {
        for (const ms of [1, 2, 5, 17, 30]) {
            const start = performance.now();
            BrsDevice.sleep(ms);
            const elapsed = performance.now() - start;
            expect(elapsed).toBeGreaterThanOrEqual(ms);
            expect(elapsed).toBeLessThan(ms + 15);
        }
    });

    test("zero and negative values return at once", () => {
        const start = performance.now();
        BrsDevice.sleep(0);
        BrsDevice.sleep(-5);
        expect(performance.now() - start).toBeLessThan(5);
    });

    test("sleepUntil waits for an absolute deadline", () => {
        const start = performance.now();
        BrsDevice.sleepUntil(start + 10);
        expect(performance.now() - start).toBeGreaterThanOrEqual(10);
    });

    test("a thread stuck in a long Sleep ends promptly when terminated", async () => {
        const bin = path.resolve(__dirname, "../../packages/node/bin/brs.node");
        const worker = new Worker(
            `const { BrsDevice } = require(${JSON.stringify(bin)}); require("worker_threads").parentPort.postMessage("in"); BrsDevice.sleep(60000);`,
            { eval: true }
        );
        await new Promise((resolve, reject) => {
            worker.once("message", resolve);
            worker.once("error", reject);
        });
        const start = performance.now();
        await worker.terminate();
        expect(performance.now() - start).toBeLessThan(2000);
    }, 20000);
});
