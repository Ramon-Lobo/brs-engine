const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const brs = require("../../../packages/node/bin/brs.node.js");
const { mountCommonVolume } = require("../../testUtils/methodSurface");

mountCommonVolume(brs);

const { SGNodeFactory, fromSGNode, toSGNode } = scenegraph;

// A copy of a node's serialized form that, like one sent from another thread, has no live twin here.
function receive(node, type, edit) {
    const payload = JSON.parse(JSON.stringify(fromSGNode(node, true)));
    delete payload._address_;
    edit?.(payload);
    return toSGNode(payload, type, "", false);
}

const sharedKeys = (node) =>
    [...node.getNodeFieldsReadOnly()].filter(([, field]) => field.isShared()).map(([key]) => key);

describe("rebuilding a node from its serialized form keeps untouched class defaults shared", () => {
    it.each(["Group", "Rectangle", "Label", "Poster", "ContentNode"])("%s: same fields as a new node", (type) => {
        const created = SGNodeFactory.createNode(type);
        const received = receive(created, type);
        expect([...received.getNodeFieldsReadOnly().keys()]).toEqual([...created.getNodeFieldsReadOnly().keys()]);
        expect(received.getElements().map(String)).toEqual(created.getElements().map(String));
        expect(received.getValues().map(String)).toEqual(created.getValues().map(String));
        // Only fields that were never shared in the first place (e.g. `change`, a Label's font) are own.
        expect(sharedKeys(received)).toEqual(sharedKeys(created));
    });

    it("copies a default once the serialized value differs, and keeps the written value", () => {
        const created = SGNodeFactory.createNode("Rectangle");
        const received = receive(created, "Rectangle", (payload) => {
            payload.width = 320;
            payload.translation = [10, 20];
        });
        expect(received.getValueJS("width")).toBe(320);
        expect(received.getValueJS("translation")).toEqual([10, 20]);
        expect(sharedKeys(received)).not.toContain("width");
        expect(sharedKeys(received)).not.toContain("translation");
        expect(sharedKeys(received)).toContain("height");
        // the class default itself is untouched
        expect(SGNodeFactory.createNode("Rectangle").getValueJS("width")).toBe(0);
        expect(SGNodeFactory.createNode("Rectangle").getValueJS("translation")).toEqual([0, 0]);
    });

    it("treats an integer that equals a float default as the default", () => {
        const created = SGNodeFactory.createNode("Group");
        const received = receive(created, "Group", (payload) => {
            payload.opacity = 1;
        });
        expect(sharedKeys(received)).toContain("opacity");
        expect(received.getValueJS("opacity")).toBe(1);
    });

    it("does not treat -0 as the default 0", () => {
        const created = SGNodeFactory.createNode("Group");
        const received = receive(created, "Group", (payload) => {
            payload.rotation = -0;
        });
        expect(Object.is(received.getValueJS("rotation"), -0)).toBe(true);
        expect(sharedKeys(received)).not.toContain("rotation");
    });

    it("still runs a subclass's own work for a field left at its default", () => {
        const created = SGNodeFactory.createNode("LayoutGroup");
        const received = receive(created, "LayoutGroup");
        expect(received.isDirty).toBe(true);
        expect(received.getValueJS("layoutDirection")).toBe(created.getValueJS("layoutDirection"));
    });

    it("a write to the rebuilt node does not reach the class default", () => {
        const received = receive(SGNodeFactory.createNode("Rectangle"), "Rectangle");
        received.setValue("width", new brs.Float(50));
        expect(received.getValueJS("width")).toBe(50);
        expect(SGNodeFactory.createNode("Rectangle").getValueJS("width")).toBe(0);
    });
});

describe("Node.getValue on a still-shared class default", () => {
    it("does not give the node its own copy of a scalar default", () => {
        const node = SGNodeFactory.createNode("Rectangle");
        expect(node.getValue("opacity").getValue()).toBe(1);
        expect(sharedKeys(node)).toContain("opacity");
    });

    it("hands out a copy, so changing it does not change the default", () => {
        const node = SGNodeFactory.createNode("Rectangle");
        const value = node.getValue("opacity");
        expect(value).not.toBe(node.getNodeFieldsReadOnly().get("opacity").getValue(false));
    });

    it("gives the node its own copy of an array default, which callers append to in place", () => {
        const group = SGNodeFactory.createNode("ButtonGroup");
        const other = SGNodeFactory.createNode("ButtonGroup");
        group.getValue("buttons").elements.push(new brs.BrsString("Only here"));
        expect(group.getValueJS("buttons")).toEqual(["Only here"]);
        expect(other.getValueJS("buttons")).toEqual([]);
        expect(SGNodeFactory.createNode("ButtonGroup").getValueJS("buttons")).toEqual([]);
    });

    it("answers invalid for an unknown field", () => {
        expect(SGNodeFactory.createNode("Group").getValue("noSuchField")).toBe(brs.BrsInvalid.Instance);
    });
});
