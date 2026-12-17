const vm = require("vm");
const v8 = require("v8");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { Node, SGNodeFactory, BrightScriptExtension } = scenegraph;
const { BrsObjects, BrsString, Interpreter, isInvalid } = core;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

/** WeakRef targets stay alive until the current job ends, so give the loop a turn before collecting. */
async function collect() {
    for (let i = 0; i < 2; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        gc();
    }
}

/** createObject("roSGNode", type) run from `host`'s scope (a component's init, callFunc or observer). */
function createObject(host, type) {
    const interpreter = new Interpreter();
    interpreter.environment.hostNode = host;
    const node = BrsObjects.get("roSGNode")(interpreter, new BrsString(type));
    interpreter.environment.hostNode = undefined;
    return node;
}

/** What BrightScript's node.getParent() returns. */
function getParent(node) {
    const interpreter = new Interpreter();
    return interpreter.call(node.getMethod("getparent"), [], node.m, interpreter.location);
}

describe("getParent() of a node made by createObject in a component scope", () => {
    beforeAll(() => {
        new BrightScriptExtension().onInit();
    });

    test("reports the creating component, for a group and a ContentNode", () => {
        const creator = new Node([], "Group");
        for (const type of ["Group", "ContentNode"]) {
            const node = createObject(creator, type);
            expect(getParent(node)).toBe(creator);
        }
    });

    test("is a back-pointer only: not a child, and the engine's own tree walks see a detached node", () => {
        const creator = new Node([], "Group");
        const node = createObject(creator, "Group");
        expect(getParent(node)).toBe(creator);
        expect(creator.getNodeChildren()).toHaveLength(0);
        expect(isInvalid(node.getNodeParent())).toBe(true);
        expect(node.isMounted()).toBe(false);
    });

    test("is replaced by appendChild and gone after removeChild", () => {
        const creator = new Node([], "Group");
        const other = new Node([], "Group");
        const node = createObject(creator, "Group");
        other.appendChildToParent(node);
        expect(getParent(node)).toBe(other);
        other.removeChildByReference(node);
        expect(isInvalid(getParent(node))).toBe(true);
    });

    test("is not set outside a component scope or in a Task node's scope", () => {
        expect(isInvalid(getParent(createObject(undefined, "Group")))).toBe(true);
        expect(isInvalid(getParent(createObject(SGNodeFactory.createNode("Task"), "Group")))).toBe(true);
        expect(isInvalid(getParent(createObject(SGNodeFactory.createNode("Task"), "ContentNode")))).toBe(true);
    });

    test("reports the Scene for nodes its own scope creates, without adding them to its children", () => {
        const scene = SGNodeFactory.createNode("Scene");
        const screen = new Node([], "Group");
        scene.appendChildToParent(screen);
        for (const type of ["Group", "ContentNode"]) {
            const node = createObject(scene, type);
            expect(getParent(node)).toBe(scene);
            expect(isInvalid(node.getNodeParent())).toBe(true);
        }
        expect(scene.getNodeChildren()).toEqual([screen]);
    });

    test("does not keep the creator alive, and is gone once the creator is collected", async () => {
        let creatorRef;
        let node;
        (() => {
            const creator = new Node([], "Group");
            creatorRef = new WeakRef(creator);
            node = createObject(creator, "ContentNode");
            expect(getParent(node)).toBe(creator);
        })();
        await collect();
        expect(creatorRef.deref()).toBeUndefined();
        expect(isInvalid(getParent(node))).toBe(true);
    });
});
