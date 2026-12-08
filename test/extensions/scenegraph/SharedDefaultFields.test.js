const v8 = require("v8");
const vm = require("vm");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");
const { mountCommonVolume } = require("../../testUtils/methodSurface");

const { SGNodeFactory } = scenegraph;
const { BrsString, BrsBoolean, Float, Interpreter, Callable, ValueKind } = core;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

const create = (type) => SGNodeFactory.createNode(type);
const text = (value) => new BrsString(value);
const names = (node) => node.getElements().map((name) => name.toString());
const insertionOrder = (node) => Array.from(node.fields.keys());
const sharedKeys = (node) =>
    Array.from(node.fields)
        .filter(([, field]) => field.isShared())
        .map(([key]) => key);

beforeAll(() => {
    mountCommonVolume(core);
});

/**
 * A built-in field whose default is an immutable scalar is one `Field` per node class until a node
 * writes, observes or links it. Enumeration (count, names, order) must not depend on that.
 */
describe("default fields shared per node class", () => {
    const interpreter = new Interpreter();

    it("two fresh nodes of a class point at the same default field", () => {
        const first = create("Rectangle");
        const second = create("Rectangle");
        expect(first.fields.get("opacity")).toBe(second.fields.get("opacity"));
        expect(first.fields.get("opacity").isShared()).toBe(true);
        expect(sharedKeys(first).length).toBeGreaterThan(10);
    });

    it("keeps a default that holds a node per node", () => {
        const first = create("Label");
        const second = create("Label");
        expect(first.fields.get("font").isShared()).toBe(false);
        expect(first.fields.get("font")).not.toBe(second.fields.get("font"));
    });

    it("shares an array default, hands out copies of it and keeps writes apart", () => {
        const first = create("Group");
        const second = create("Group");
        expect(first.fields.get("translation")).toBe(second.fields.get("translation"));
        const read = first.get(text("translation"));
        expect(read).not.toBe(first.fields.get("translation").getValue(false));
        read.getElements()[0] = new Float(99);
        expect(first.getValueJS("translation")).toEqual([0, 0]);
        expect(first.fields.get("translation").isShared()).toBe(true);
        const listed = first.getMethod("getFields").call(interpreter).get(text("translation"));
        expect(listed).not.toBe(first.fields.get("translation").getValue(false));
        first.setValue("translation", new core.RoArray([new Float(5), new Float(6)]));
        expect(first.getValueJS("translation")).toEqual([5, 6]);
        expect(second.getValueJS("translation")).toEqual([0, 0]);
        expect(create("Group").getValueJS("translation")).toEqual([0, 0]);
    });

    it("a write reaches only the node written to", () => {
        const first = create("Rectangle");
        const second = create("Rectangle");
        first.setValue("opacity", new Float(0.25));
        first.setValue("id", text("first"));
        expect(first.getValueJS("opacity")).toBe(0.25);
        expect(second.getValueJS("opacity")).toBe(1);
        expect(create("Rectangle").getValueJS("opacity")).toBe(1);
        expect(second.getValueJS("id")).toBe("");
        expect(first.fields.get("opacity").isShared()).toBe(false);
        expect(second.fields.get("opacity").isShared()).toBe(true);
    });

    it("a script read hands out a copy and leaves the default shared", () => {
        const first = create("Rectangle");
        const second = create("Rectangle");
        const before = sharedKeys(first);
        const value = first.get(text("width"));
        expect(value).not.toBe(first.fields.get("width").getValue(false));
        expect(first.getValueJS("visible")).toBe(true);
        expect(sharedKeys(first)).toEqual(before);
        expect(second.get(text("width")).toString()).toBe(value.toString());
    });

    it("getFields values are copies, so changing one cannot reach another node", () => {
        const first = create("Label");
        const second = create("Label");
        const fields = first.getMethod("getFields").call(interpreter);
        const stored = second.fields.get("text").getValue(false);
        for (const [, value] of fields.elements) {
            expect(value === stored).toBe(false);
        }
        expect(fields.get(text("text")).toString()).toBe("");
    });

    it("an observer stays on the node it was added to", () => {
        const first = create("Group");
        const second = create("Group");
        let calls = 0;
        const callback = new Callable("onVisible", {
            signature: { args: [], returns: ValueKind.Void },
            impl: () => {
                calls++;
                return core.BrsInvalid.Instance;
            },
        });
        first.resolveField("visible").addObserver("unscoped", interpreter, callback, first, text("visible"));
        expect(first.fields.get("visible").isObserved()).toBe(true);
        expect(second.fields.get("visible").isObserved()).toBe(false);
        expect(second.fields.get("visible").isShared()).toBe(true);
        expect(calls).toBe(0);
    });

    it("refuses a change made straight on a shared default", () => {
        const node = create("Group");
        const shared = node.fields.get("visible");
        expect(() => shared.setValue(BrsBoolean.False)).toThrow(/shared class default/);
        expect(() => shared.setContainer(node)).toThrow(/shared class default/);
        expect(create("Group").getValueJS("visible")).toBe(true);
    });

    it("enumerates the same names in the same order before and after fields are used", () => {
        for (const type of ["Node", "Group", "Rectangle", "Label", "Poster", "ContentNode", "Timer", "Task"]) {
            const fresh = create(type);
            const used = create(type);
            const count = used.fields.size;
            for (const key of insertionOrder(used).reverse()) {
                used.resolveField(key);
            }
            used.setValue("id", text("used"));
            expect(insertionOrder(used), type).toEqual(insertionOrder(fresh));
            expect(names(used), type).toEqual(names(fresh));
            expect(used.fields.size, type).toBe(count);
            expect(sharedKeys(used), type).toEqual([]);
        }
    });

    it("getNodeFields hands out fields the caller may change", () => {
        const node = create("Rectangle");
        const order = insertionOrder(node);
        const fields = node.getNodeFields();
        expect(Array.from(fields.keys())).toEqual(order);
        for (const field of fields.values()) {
            expect(field.isShared()).toBe(false);
        }
        fields.get("width").setValue(new Float(12));
        expect(node.getValueJS("width")).toBe(12);
        expect(create("Rectangle").getValueJS("width")).toBe(0);
    });

    it("a clone keeps its own values and does not write through to the original", () => {
        const original = create("Rectangle");
        original.setValue("width", new Float(40));
        const clone = original.cloneNode(false, interpreter);
        expect(clone.getValueJS("width")).toBe(40);
        expect(insertionOrder(clone)).toEqual(insertionOrder(original));
        clone.setValue("height", new Float(7));
        clone.setValue("width", new Float(41));
        expect(original.getValueJS("height")).toBe(0);
        expect(original.getValueJS("width")).toBe(40);
        expect(create("Rectangle").getValueJS("height")).toBe(0);
    });

    it("integer and string defaults read back with their own type", () => {
        const timer = create("Timer");
        expect(timer.get(text("repeat")).toString()).toBe("false");
        const label = create("Label");
        expect(label.get(text("maxLines")).getValue()).toBe(0);
    });
});

describe("memory per node with shared default fields", () => {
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
        expect(keep).toHaveLength(count);
        return (process.memoryUsage().heapUsed - before) / count;
    }

    // before: Group about 10.7 KB, Rectangle 12.0 KB, Poster 17.3 KB, Label 21.4 KB
    it("a Group and a Rectangle stay under 6 KB, a Poster under 8 KB and a Label under 12 KB", () => {
        expect(bytesEach(() => create("Group"))).toBeLessThan(6000);
        expect(bytesEach(() => create("Rectangle"))).toBeLessThan(6000);
        expect(bytesEach(() => create("Poster"))).toBeLessThan(8000);
        expect(bytesEach(() => create("Label"))).toBeLessThan(12000);
    });

    it("writing a few fields costs only those fields", () => {
        const plain = bytesEach(() => create("Rectangle"));
        const written = bytesEach(() => {
            const node = create("Rectangle");
            node.setValue("width", new Float(10));
            node.setValue("height", new Float(10));
            node.setValue("id", text("box"));
            return node;
        });
        expect(written - plain).toBeLessThan(1500);
    });
});
