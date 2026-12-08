const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const brs = require("../../../packages/node/bin/brs.node.js");
const { mountCommonVolume } = require("../../testUtils/methodSurface");

mountCommonVolume(brs);

// Serializing a node for another thread only reads its fields, so the class defaults the node still
// shares must stay shared instead of becoming a per-node copy.
describe("serializing a node keeps untouched class defaults shared", () => {
    const sharedCount = (node) => [...node.getNodeFieldsReadOnly().values()].filter((f) => f.isShared()).length;

    it("does not materialize fields in fromSGNode", () => {
        const node = scenegraph.SGNodeFactory.createNode("Rectangle");
        const before = sharedCount(node);
        const keysBefore = [...node.getNodeFieldsReadOnly().keys()];
        expect(before).toBeGreaterThan(0);
        const serialized = scenegraph.fromSGNode(node, true);
        expect(sharedCount(node)).toBe(before);
        expect([...node.getNodeFieldsReadOnly().keys()]).toEqual(keysBefore);
        expect(serialized.width).toBeDefined();
    });

    it("still copies the defaults for a caller that may write", () => {
        const node = scenegraph.SGNodeFactory.createNode("Rectangle");
        node.getNodeFields();
        expect(sharedCount(node)).toBe(0);
    });
});
