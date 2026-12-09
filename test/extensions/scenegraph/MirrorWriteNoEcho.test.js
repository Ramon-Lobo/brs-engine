const fs = require("fs");
const path = require("path");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { SGNodeFactory, SGNodeType, Task } = scenegraph;
const { BrsDevice, BrsString } = core;

/**
 * A write that mirrors another thread's change (Task.handleSetFieldRequest passes sync = false)
 * must never be synced back to that thread, or the two copies bounce the same value forever.
 * Every node class that overrides `setValue` has to forward the `sync` argument to the base class.
 * This walks every built-in node type so a new override that drops it fails here.
 */
describe("a mirrored field write is not echoed back", () => {
    beforeAll(() => {
        // Nodes with a default font resolve it from the common: volume; mount it once.
        const commonZip = fs.readFileSync(path.join(__dirname, "../../../packages/scenegraph/assets/common.zip"));
        BrsDevice.fileSystem.setup(commonZip.buffer, new ArrayBuffer(1024 * 1024), new ArrayBuffer(1024 * 1024));
    });

    const types = Object.values(SGNodeType).filter((t) => typeof t === "string");

    test("the walk covers the built-in node types", () => {
        expect(types.length).toBeGreaterThan(50);
    });

    test.each(types)("%s", (type) => {
        const node = SGNodeFactory.createNode(type);
        if (!node) {
            return; // abstract or non-instantiable type
        }
        // A mirrored write can legitimately make the node change OTHER fields itself (a derived
        // loadStatus, a recomputed width); those are this thread's own changes. What must not
        // happen is the written field going back to the thread it came from.
        let echoed = [];
        node.rendezvousSet = (name) => echoed.push(name);
        const bounced = [];
        for (const [name, field] of [...node.fields]) {
            echoed = [];
            node.setValue(name, field.getValue(false), false, undefined, false);
            if (echoed.includes(name.toLowerCase())) {
                bounced.push(name);
            }
        }
        expect(bounced).toEqual([]);
    });

    test("the probe sees a normal write (the walk is not vacuous)", () => {
        for (const type of ["Label", "Video", "Poster", "Timer", "RowList"]) {
            const node = SGNodeFactory.createNode(type);
            const echoed = [];
            node.rendezvousSet = (name) => echoed.push(name);
            const [name, field] = [...node.fields][0];
            node.setValue(name, field.getValue(false));
            expect(echoed, type).toEqual([name]);
        }
    });

    test("a Task applying a remote set on a node whose class overrides setValue does not echo it", () => {
        const task = new Task([], "MyTask");
        task.threadId = 1;
        task.active = true;
        task.inThread = false;
        for (const type of ["Video", "Label", "Poster", "RowList"]) {
            const node = SGNodeFactory.createNode(type);
            const echoed = [];
            node.rendezvousSet = (name) => echoed.push(name);
            const key = type === "Video" ? "debug" : "id";
            task.handleSetFieldRequest(node, { id: 3, action: "set", type: "node", address: node.getAddress(), key, value: key === "debug" ? true : "x" });
            expect(echoed, type).toEqual([]);
            expect(node.getValueJS(key), type).toEqual(key === "debug" ? true : "x");
        }
    });

    test("a local write on the render side still reaches observers and is synced", () => {
        const node = SGNodeFactory.createNode("Label");
        const echoed = [];
        node.rendezvousSet = (name) => echoed.push(name);
        node.setValue("text", new BrsString("hello"));
        expect(echoed).toEqual(["text"]);
        expect(node.getValueJS("text")).toBe("hello");
    });
});
