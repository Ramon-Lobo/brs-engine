const v8 = require("v8");
const vm = require("vm");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");
const { methodSurface, nodeSurfaces, mountCommonVolume } = require("../../testUtils/methodSurface");
const recorded = require("./resources/node-method-surface.json");

const { SGNodeFactory } = scenegraph;
const { BrsString, BrsBoolean, Interpreter, RoHttpAgent } = core;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

const create = (type) => SGNodeFactory.createNode(type);
const text = (value) => new BrsString(value);

beforeAll(() => {
    mountCommonVolume(core);
});

/**
 * The ~83 methods of a node are defined once per node class and bound to a node the first time one
 * is looked up on it. `node-method-surface.json` was recorded on the build before that change.
 */
describe("method surface of nodes", () => {
    it("is the recorded one for every built-in node type", () => {
        const current = nodeSurfaces(scenegraph);
        expect(Object.keys(current.types)).toEqual(Object.keys(recorded.types));
        for (const [type, index] of Object.entries(current.types)) {
            expect(current.surfaces[index], type).toEqual(recorded.surfaces[recorded.types[type]]);
        }
    });

    it("is the same for the first node of a class and for later ones", () => {
        const first = methodSurface(create("Rectangle"));
        expect(methodSurface(create("Rectangle"))).toEqual(first);
        expect(methodSurface(create("Rectangle"))).toEqual(first);
    });
});

describe("node methods shared per class", () => {
    const interpreter = new Interpreter();

    it("shares one table between nodes of a class", () => {
        const first = create("Group");
        const second = create("Group");
        expect(first.interfaces).toBe(second.interfaces);
        expect(first.interfaces).not.toBe(create("Label").interfaces);
    });

    it("binds each lookup to its own node", () => {
        const parent = create("Group");
        const empty = create("Group");
        const child = create("Label");
        const append = parent.getMethod("appendChild");
        const countEmpty = empty.getMethod("getChildCount");
        expect(append.call(interpreter, child)).toBe(BrsBoolean.True);
        expect(countEmpty.call(interpreter).getValue()).toBe(0);
        expect(parent.getMethod("getChildCount").call(interpreter).getValue()).toBe(1);
        expect(child.getMethod("getParent").call(interpreter)).toBe(parent);
        expect(parent.getMethod("getChildCount")).toBe(parent.getMethod("GetChildCount"));
        expect(parent.getMethod("getChildCount")).not.toBe(countEmpty);
    });

    it("keeps the ContentNode overrides per ContentNode", () => {
        const one = create("ContentNode");
        const two = create("ContentNode");
        const plain = create("Node");
        two.setValueSilent("title", text("two"));
        const base = one.getMethod("count").call(interpreter).getValue();
        expect(two.getMethod("count").call(interpreter).getValue()).toBe(base + 1);
        expect(two.getMethod("hasField").call(interpreter, text("title"))).toBe(BrsBoolean.True);
        expect(plain.getMethod("hasField").call(interpreter, text("title"))).toBe(BrsBoolean.False);
        expect(one.interfaces).toBe(two.interfaces);
        expect(one.interfaces).not.toBe(plain.interfaces);
    });

    it("answers callFunc with every argument count through one shared method", () => {
        const callFunc = create("Group").getMethod("callFunc");
        expect(callFunc.signatures).toHaveLength(11);
        expect(callFunc.signatures).toBe(create("Group").getMethod("callFunc").signatures);
    });
});

describe("ifHttpAgent on a node", () => {
    const interpreter = new Interpreter();
    const headers = (node) => [...node.getMethod("getHttpAgent").call(interpreter).customHeaders.entries()];

    it("does not create the agent until it is used", () => {
        const node = create("Group");
        node.getMethod("findNode");
        expect(node.hasInterface("ifHttpAgent")).toBe(true);
        expect(node.lazyHttpAgent).toBeUndefined();
        node.getMethod("addHeader").call(interpreter, text("x-a"), text("1"));
        expect(node.lazyHttpAgent).toBeInstanceOf(RoHttpAgent);
    });

    it("acts on the agent of the node it is called on", () => {
        const first = create("Group");
        const second = create("Group");
        first.getMethod("addHeader").call(interpreter, text("x-first"), text("1"));
        second.getMethod("addHeader").call(interpreter, text("x-second"), text("2"));
        expect(headers(first)).toEqual([["x-first", "1"]]);
        expect(headers(second)).toEqual([["x-second", "2"]]);
    });

    it("follows setHttpAgent without changing the node's method table", () => {
        const node = create("Group");
        const other = create("Group");
        const addHeader = node.getMethod("addHeader");
        addHeader.call(interpreter, text("x-old"), text("1"));
        const agent = new RoHttpAgent();
        expect(node.getMethod("setHttpAgent").call(interpreter, agent)).toBe(BrsBoolean.True);
        expect(node.getMethod("getHttpAgent").call(interpreter)).toBe(agent);
        // also through the Callable obtained before the agent was replaced
        addHeader.call(interpreter, text("x-new"), text("2"));
        expect([...agent.customHeaders.entries()]).toEqual([["x-new", "2"]]);
        expect(node.getMethod("enableCookies").call(interpreter).toString()).toBe("invalid");
        expect(agent.cookiesEnabled).toBe(true);
        expect(node.interfaces).toBe(other.interfaces);
        expect(headers(other)).toEqual([]);
    });
});

describe("memory per node", () => {
    /** Bytes of live heap one node costs, measured over `count` retained nodes. */
    function bytesEach(make, count = 1500) {
        for (let i = 0; i < 50; i++) {
            make();
        }
        const keep = new Array(count);
        gc();
        gc();
        const before = process.memoryUsage().heapUsed;
        for (let i = 0; i < count; i++) {
            keep[i] = make();
        }
        gc();
        gc();
        const after = process.memoryUsage().heapUsed;
        expect(keep).toHaveLength(count);
        return (after - before) / count;
    }

    // Before, the first method looked up on a node built 83 Callables for it: about 70 KB on top of the node.
    it("looking up methods on a node adds less than 2 KB to it", () => {
        const plain = bytesEach(() => create("Group"));
        const used = bytesEach(() => {
            const node = create("Group");
            node.getMethod("findNode");
            node.getMethod("observeField");
            node.getMethod("createChild");
            return node;
        });
        expect(used - plain).toBeLessThan(2000);
    });

    it("a plain Node that had a method called stays under 10 KB", () => {
        expect(
            bytesEach(() => {
                const node = create("Node");
                node.getMethod("getChildCount");
                return node;
            })
        ).toBeLessThan(10000);
    });
});

describe("state shared per node class", () => {
    it("keeps the default field models on the class, not on every node", () => {
        const first = create("ContentNode");
        expect(Object.hasOwn(first, "defaultFields")).toBe(false);
        expect(first.constructor.defaultFields.length).toBeGreaterThan(100);
        expect(Object.hasOwn(create("Label"), "defaultFields")).toBe(false);
    });

    it("gives nodes of one class the same default fields as before, independently", () => {
        const one = create("Label");
        const two = create("Label");
        expect([...one.getNodeFields().keys()]).toEqual([...two.getNodeFields().keys()]);
        expect(one.getNodeFields().has("text")).toBe(true);
        one.setValueSilent("text", new BrsString("changed"));
        expect(two.getValueJS("text")).toBe("");
        expect(one.getValueJS("text")).toBe("changed");
    });

    it("a ContentNode stays under 7 KB and a plain Node under 6 KB", () => {
        const bytesEach = (make, count = 1500) => {
            for (let i = 0; i < 50; i++) {
                make();
            }
            const keep = new Array(count);
            gc();
            gc();
            const before = process.memoryUsage().heapUsed;
            for (let i = 0; i < count; i++) {
                keep[i] = make();
            }
            gc();
            gc();
            expect(keep).toHaveLength(count);
            return (process.memoryUsage().heapUsed - before) / count;
        };
        // before: about 10.5 KB (112 default field models per ContentNode) and 4.3 KB
        expect(bytesEach(() => create("ContentNode"))).toBeLessThan(7000);
        expect(bytesEach(() => create("Node"))).toBeLessThan(6000);
    });
});
