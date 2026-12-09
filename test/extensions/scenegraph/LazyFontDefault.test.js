const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");
const { mountCommonVolume } = require("../../testUtils/methodSurface");

const { SGNodeFactory, fromSGNode, toSGNode } = scenegraph;
const { BrsString, Int32, Interpreter, Callable, ValueKind } = core;

const create = (type) => SGNodeFactory.createNode(type);
const text = (value) => new BrsString(value);
const isLazy = (node, key) => node.getNodeFieldsReadOnly().get(key).isLazy();
const keys = (node) => [...node.getNodeFieldsReadOnly().keys()];

beforeAll(() => {
    mountCommonVolume(core);
});

// A Label's `font` is a Font node. It is built when the node first reads or writes the field, but the
// field is listed, typed and ordered like any other from the start.
describe("a font field's default node is built on first use", () => {
    it("holds no Font node on a new node, in any font field", () => {
        const label = create("Label");
        expect(isLazy(label, "font")).toBe(true);
        const button = create("Button");
        expect(isLazy(button, "textfont")).toBe(true);
        expect(isLazy(button, "focusedtextfont")).toBe(true);
    });

    it("lists the field, in the same place, whether or not it was used", () => {
        const untouched = create("Label");
        const used = create("Label");
        used.get(text("font"));
        expect(keys(untouched)).toEqual(keys(used));
        expect(keys(untouched).indexOf("font")).toBe(keys(untouched).indexOf("color") + 1);
        expect(untouched.getElements().map(String)).toEqual(used.getElements().map(String));
        expect(untouched.getNodeFieldsReadOnly().get("font").getType()).toBe(
            used.getNodeFieldsReadOnly().get("font").getType()
        );
    });

    it("answers a Font node on the first read, and the same one afterwards", () => {
        const label = create("Label");
        const first = label.get(text("font"));
        expect(isLazy(label, "font")).toBe(false);
        expect(first.nodeSubtype).toBe("Font");
        expect(label.get(text("font"))).toBe(first);
        expect(first.getValueJS("size")).toBe(24);
        expect(first.getValueJS("uri")).toBe("");
    });

    it("gives each node its own Font", () => {
        const first = create("Label");
        const second = create("Label");
        const font = first.get(text("font"));
        font.setValue("size", new Int32(40));
        expect(second.get(text("font")).getValueJS("size")).toBe(24);
        expect(second.get(text("font"))).not.toBe(font);
    });

    it("builds the named system font of a default such as a Button's focusedTextFont", () => {
        const button = create("Button");
        const font = button.get(text("focusedTextFont"));
        expect(font.nodeSubtype).toBe("Font");
        expect(font.getValueJS("size")).toBeGreaterThan(0);
        expect(button.get(text("focusedTextFont"))).toBe(font);
    });

    it("keeps a size set through the field's Font", () => {
        const label = create("Label");
        label.get(text("font")).setValue("size", new Int32(33));
        expect(label.get(text("font")).getValueJS("size")).toBe(33);
    });

    it("keeps an observer added before the Font is built", () => {
        const label = create("Label");
        const interpreter = new Interpreter();
        const callback = new Callable("onFont", {
            signature: { args: [], returns: ValueKind.Void },
            impl: () => core.BrsInvalid.Instance,
        });
        label.resolveField("font").addObserver("unscoped", interpreter, callback, label, text("font"));
        expect(isLazy(label, "font")).toBe(true);
        expect(label.getNodeFieldsReadOnly().get("font").isObserved()).toBe(true);
        label.get(text("font"));
        expect(isLazy(label, "font")).toBe(false);
        expect(label.getNodeFieldsReadOnly().get("font").isObserved()).toBe(true);
    });

    it("replaces the default when a font is written first", () => {
        const label = create("Label");
        const font = create("Font");
        font.setValue("size", new Int32(55));
        label.setValue("font", font);
        expect(isLazy(label, "font")).toBe(false);
        expect(label.get(text("font"))).toBe(font);
    });

    it("reads a Font node back from a font written by name", () => {
        const label = create("Label");
        label.setValue("font", text("font:LargeBoldSystemFont"));
        expect(label.get(text("font")).nodeSubtype).toBe("Font");
    });

    it("clones to a node that shares the original's Font, as before", () => {
        const label = create("Label");
        const clone = label.getMethod("clone").call(new Interpreter(), core.BrsBoolean.False);
        expect(clone.get(text("font"))).toBe(label.get(text("font")));
    });

    it("serializes the Font and rebuilds it on the receiving side", () => {
        const label = create("Label");
        label.get(text("font")).setValue("size", new Int32(31));
        const payload = JSON.parse(JSON.stringify(fromSGNode(label, true)));
        delete payload._address_;
        expect(payload.font._node_).toBe("Font:Font");
        expect(payload.font.size).toBe(31);
        const received = toSGNode(payload, "Label", "", false);
        expect(received.get(text("font")).getValueJS("size")).toBe(31);
    });

    it("serializes a Label that never used its font like one that did", () => {
        const untouched = create("Label");
        const used = create("Label");
        used.get(text("font"));
        const strip = (value) =>
            JSON.parse(JSON.stringify(value, (key, item) => (key.startsWith("_address") ? undefined : item)));
        expect(strip(fromSGNode(untouched, true))).toEqual(strip(fromSGNode(used, true)));
    });

    it("prints the Font a node holds in either state", () => {
        const untouched = create("Label");
        const used = create("Label");
        used.get(text("font"));
        expect(untouched.toString()).toBe(used.toString());
    });

    it("does not build the Font to draw with it", () => {
        const label = create("Label");
        const drawn = scenegraph.Font.drawFontOf(label.getFontForDraw("font"));
        expect(drawn.constructor.name).toBe("RoFont");
        expect(isLazy(label, "font")).toBe(true);
        // an own font is what gets drawn once there is one
        label.get(text("font")).setValue("size", new Int32(60));
        expect(scenegraph.Font.drawFontOf(label.getFontForDraw("font"))).not.toBe(drawn);
    });

    // The resolution a Font is built for is the one in force when the node was created, as it was
    // when the Font was built up front.
    describe("resolution", () => {
        const { sgRoot } = scenegraph;
        const withResolution = (resolution) => {
            sgRoot._scene = resolution ? { ui: { resolution } } : undefined;
        };
        afterEach(() => withResolution(undefined));

        it("keeps a pre-scene Label at the HD size when read after an FHD scene exists", () => {
            withResolution(undefined);
            const pre = create("Label");
            const button = create("Button");
            withResolution("FHD");
            expect(pre.get(text("font")).getValueJS("size")).toBe(24);
            const drawn = scenegraph.Font.drawFontOf(button.getFontForDraw("textFont"));
            const eager = scenegraph.Font.drawFontOf(button.get(text("textFont")));
            expect(drawn.measureTextHeight()).toBe(eager.measureTextHeight());
        });

        it("draws a pre-scene Label with the HD font in an FHD app", () => {
            withResolution(undefined);
            const pre = create("Label");
            withResolution("FHD");
            const drawn = scenegraph.Font.drawFontOf(pre.getFontForDraw("font"));
            const hdHeight = drawn.measureTextHeight();
            const created = create("Label");
            expect(scenegraph.Font.drawFontOf(created.getFontForDraw("font")).measureTextHeight()).toBeGreaterThan(
                hdHeight
            );
            expect(isLazy(pre, "font")).toBe(true);
        });

        it("gives a Label created in an FHD scene the FHD size", () => {
            withResolution("FHD");
            const label = create("Label");
            withResolution(undefined);
            expect(label.get(text("font")).getValueJS("size")).toBe(36);
        });

        it("gives a Label created in an FHD scene the FHD size when it is read in the scene", () => {
            withResolution("FHD");
            expect(create("Label").get(text("font")).getValueJS("size")).toBe(36);
        });

        it("gives a Label created without a scene (as in a Task before getScene) the HD size", () => {
            withResolution(undefined);
            const task = create("Label");
            withResolution("FHD");
            expect(task.get(text("font")).getValueJS("size")).toBe(24);
        });
    });

    describe("address search", () => {
        const group = (n) => {
            const parent = create("Group");
            const labels = [];
            for (let i = 0; i < n; i++) {
                const label = create("Label");
                labels.push(label);
                parent.appendChildToParent(label);
            }
            return { parent, labels };
        };

        it("does not build untouched fonts while searching fields for an address", () => {
            const { parent, labels } = group(5);
            expect(parent.findNodeByAddress(parent, "0xdeadbeef", true)).toBeUndefined();
            expect(labels.every((label) => isLazy(label, "font"))).toBe(true);
        });

        it("still finds a node inside a built font", () => {
            const { parent, labels } = group(5);
            const font = labels[2].get(text("font"));
            expect(parent.findNodeByAddress(parent, font.address, true)).toBe(font);
            expect(isLazy(labels[3], "font")).toBe(true);
        });
    });
});
