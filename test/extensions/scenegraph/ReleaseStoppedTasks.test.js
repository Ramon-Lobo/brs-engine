const vm = require("vm");
const v8 = require("v8");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");

const { Task, sgRoot, SGNodeFactory } = scenegraph;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

/** WeakRef targets stay alive until the current job ends, so give the loop a turn before collecting. */
async function collect() {
    for (let i = 0; i < 2; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        gc();
    }
}

describe("a stopped Task is not kept alive by the thread registry", () => {
    beforeEach(() => {
        sgRoot.setScene(SGNodeFactory.createNode("Scene"));
    });

    test("a running Task resolves through its thread id", () => {
        const task = new Task([], "Task");
        sgRoot.addTask(task);

        expect(sgRoot.getThreadTask(task.threadId)).toBe(task);
    });

    test("a stopped Task still resolves while something references it", async () => {
        const task = new Task([], "Task");
        sgRoot.addTask(task);
        sgRoot.releaseTask(task);

        await collect();

        expect(sgRoot.getThreadTask(task.threadId)).toBe(task);
        expect(sgRoot.getThreadInfo(task.threadId)).toBeDefined();
    });

    test("a stopped Task nothing references is collected, and its thread entry stays valid", async () => {
        let ref;
        let threadId;
        (() => {
            const task = new Task([], "Task");
            sgRoot.addTask(task);
            threadId = task.threadId;
            sgRoot.releaseTask(task);
            ref = new WeakRef(task);
        })();

        await collect();

        expect(ref.deref()).toBeUndefined();
        expect(sgRoot.getThreadTask(threadId)).toBeUndefined();
        expect(sgRoot.getThreadInfo(threadId)).toBeDefined();
    });

    test("a running Task is never released by the registry", async () => {
        let ref;
        let threadId;
        (() => {
            const task = new Task([], "Task");
            sgRoot.addTask(task);
            threadId = task.threadId;
            ref = new WeakRef(task);
        })();

        await collect();

        expect(ref.deref()).toBeDefined();
        expect(sgRoot.getThreadTask(threadId)).toBeDefined();
    });

    test("running a released Task again takes it back", async () => {
        const task = new Task([], "Task");
        sgRoot.addTask(task);
        sgRoot.releaseTask(task);
        sgRoot.setThread(task.threadId, task.address, task);
        // `releaseTask` is a no-op for a Task the registry does not own
        sgRoot.releaseTask(new Task([], "Task"));

        await collect();

        expect(sgRoot.getThreadTask(task.threadId)).toBe(task);
    });
});
