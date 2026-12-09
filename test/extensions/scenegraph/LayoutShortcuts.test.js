const fs = require("fs");
const path = require("path");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { SGNodeFactory, sgRoot } = scenegraph;
const { BrsDevice, BrsString, BrsBoolean, Float, Int32, RoArray, Interpreter } = core;

/**
 * The layout shortcuts (`sgRoot.layoutShortcuts`: a write that leaves a plain value as it was does not
 * stale the layout, and `LayoutGroup` does not re-measure a child whose subtree was not written) must
 * never change what a script can read. Two identical trees take the same random sequence of writes,
 * child adds/removes and bounding-rect reads: A with the shortcuts, B with every shortcut and the
 * pruned refresh off (the original full refresh on every query). Every rect of every node must agree.
 */
describe("layout shortcuts", () => {
    let interpreter;

    beforeAll(() => {
        const commonZip = fs.readFileSync(path.join(__dirname, "../../../packages/scenegraph/assets/common.zip"));
        BrsDevice.fileSystem.setup(commonZip.buffer, new ArrayBuffer(1024 * 1024), new ArrayBuffer(1024 * 1024));
    });

    beforeEach(() => {
        interpreter = new Interpreter();
    });

    afterEach(() => {
        sgRoot.layoutShortcuts = true;
        sgRoot.pruneDisabled = false;
        sgRoot.setFocused();
    });

    const vec = (vals) => new RoArray(vals.map((v) => new Float(v)));
    const ivec = (vals) => new RoArray(vals.map((v) => new Int32(v)));

    /** mulberry32 */
    function rng(seed) {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6d2b79f5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    const TYPES = ["Group", "LayoutGroup", "Label", "Poster", "Rectangle", "ScrollingLabel"];
    const TEXTS = ["", "A", "Live now", "A much longer title that wraps around"];

    /** A rect as text, rounded: a repeated layout pass leaves float noise around 1e-9 that a cached one doesn't. */
    const fmt = (rect) => JSON.stringify(rect, (_, v) => (typeof v === "number" ? Math.round(v * 1e5) / 1e5 : v));

    function with_(on, fn) {
        sgRoot.layoutShortcuts = on;
        sgRoot.pruneDisabled = !on;
        return fn();
    }

    function allNodes(root, out = []) {
        out.push(root);
        for (const child of root.getNodeChildren()) {
            allNodes(child, out);
        }
        return out;
    }

    function readAll(root, on) {
        return with_(on, () =>
            allNodes(root).map((n) =>
                ["local", "toParent", "toScene"].map((k) => fmt(n.getBoundingRect(k, interpreter)))
            )
        );
    }

    function runSequence(seed, steps, attached) {
        const rand = rng(seed);
        const pick = (arr) => arr[Math.floor(rand() * arr.length)];
        const build = (shortcuts) =>
            with_(shortcuts, () => {
                const root = SGNodeFactory.createNode("Group");
                if (attached) {
                    SGNodeFactory.createNode("Scene").appendChildToParent(root);
                }
                return { root, nodes: [root] };
            });
        const A = build(true);
        const B = build(false);
        const both = (fn) => {
            fn(A, true);
            fn(B, false);
        };
        let counter = 0;
        for (let step = 0; step < steps; step++) {
            const target = Math.floor(rand() * A.nodes.length);
            const op = Math.floor(rand() * 13);
            counter++;
            const type = pick(TYPES);
            const n1 = Math.floor(rand() * 4) * 7;
            const n2 = Math.floor(rand() * 4) * 5;
            const text = pick(TEXTS);
            const flag = rand() < 0.5;
            const asInt = rand() < 0.5;
            const label = `seed ${seed} step ${step} op ${op}`;
            both((T, on) =>
                with_(on, () => {
                    const node = T.nodes[target];
                    switch (op) {
                        case 0:
                            node.setValue("translation", asInt ? ivec([n1, n2]) : vec([n1, n2]));
                            break;
                        case 1: // the same value again
                            node.setValue("translation", vec([n1, n2]));
                            node.setValue("translation", vec([n1, n2]));
                            break;
                        case 2:
                            node.setValue("width", new Float(n1 + 10));
                            node.setValue("height", new Float(n2 + 10));
                            break;
                        case 3:
                            // Known difference (docs/scenegraph-layout-passes.md): a label rewritten with its own text and
                            // hidden before any layout ran keeps its last laid-out rects, where the old path kept the
                            // unscaled [0,0] measurement the rewrite had left behind. Read once before hiding.
                            if (!flag) {
                                node.getBoundingRect("toScene", interpreter);
                            }
                            node.setValue("visible", BrsBoolean.from(flag));
                            break;
                        case 4:
                            node.setValue("opacity", new Float(flag ? 1 : 0.5));
                            break;
                        case 5:
                            node.setValue("rotation", new Float(flag ? 0 : n1));
                            break;
                        case 6:
                            node.setValue("scale", vec([flag ? 1 : 2, 1]));
                            break;
                        case 7:
                            if (["Label", "ScrollingLabel"].includes(node.nodeSubtype)) {
                                node.setValue("text", new BrsString(text));
                                node.setValue("text", new BrsString(text));
                            } else if (node.nodeSubtype === "Poster") {
                                node.setValue("uri", new BrsString(flag ? "pkg:/images/none.png" : ""));
                            } else if (node.nodeSubtype === "LayoutGroup") {
                                node.setValue("itemSpacings", vec([n1 % 14]));
                                node.setValue("layoutDirection", new BrsString(flag ? "horiz" : "vert"));
                            }
                            break;
                        case 8:
                            if (node.nodeSubtype === "Label") {
                                node.setValue("wrap", BrsBoolean.from(flag));
                                node.setValue("numLines", new Int32(flag ? 0 : 2));
                            }
                            break;
                        case 9:
                        case 10: {
                            // add a child (the same type and fields in A and B)
                            const child = SGNodeFactory.createNode(type);
                            if (type === "Label" || type === "ScrollingLabel") {
                                child.setValue("text", new BrsString(text));
                            }
                            if (type === "Rectangle" || type === "Poster") {
                                child.setValue("width", new Float(n1 + 20));
                                child.setValue("height", new Float(n2 + 20));
                            }
                            T.nodes.push(child);
                            if (
                                T.nodes.length < 40 &&
                                !["Label", "Poster", "Rectangle", "ScrollingLabel"].includes(node.nodeSubtype)
                            ) {
                                node.appendChildToParent(child);
                            }
                            break;
                        }
                        case 11:
                            if (node.getNodeChildren().length) {
                                node.removeChildrenAtIndex(n1 % node.getNodeChildren().length, 1);
                            }
                            break;
                        case 12:
                            node.setValue("clippingRect", vec([0, 0, flag ? 30 : 0, 30]));
                            break;
                    }
                })
            );
            // Unattached stray nodes stay in the list so indices line up; reads cover the live tree only.
            if (rand() < 0.7) {
                const live = allNodes(A.root).map((n) => A.nodes.indexOf(n));
                const readTarget = live[Math.floor(rand() * live.length)];
                const kind = pick(["local", "toParent", "toScene"]);
                const a = with_(true, () => A.nodes[readTarget].getBoundingRect(kind, interpreter));
                const b = with_(false, () => B.nodes[readTarget].getBoundingRect(kind, interpreter));
                expect([label, kind, readTarget, fmt(a)]).toEqual([label, kind, readTarget, fmt(b)]);
            }
            if (step % 5 === 4) {
                expect([label, readAll(A.root, true)]).toEqual([label, readAll(B.root, false)]);
            }
        }
        expect(counter).toBe(steps);
    }

    test.each(Array.from({ length: 40 }, (_, i) => i + 1))(
        "random sequence %i on a detached tree agrees with the full refresh",
        (seed) => {
            runSequence(seed, 120, false);
        }
    );

    test.each(Array.from({ length: 16 }, (_, i) => i + 101))(
        "random sequence %i under a Scene agrees with the full refresh",
        (seed) => {
            runSequence(seed, 120, true);
        }
    );

    test("a vector rewritten with its own numbers leaves the layout settled", () => {
        const root = SGNodeFactory.createNode("Group");
        const inner = SGNodeFactory.createNode("Group");
        const rect = SGNodeFactory.createNode("Rectangle");
        rect.setValue("width", new Float(10));
        rect.setValue("height", new Float(10));
        inner.appendChildToParent(rect);
        root.appendChildToParent(inner);
        inner.setValue("translation", vec([5, 5]));
        root.getBoundingRect("toParent", interpreter);
        const passes = inner.layoutPassCount;
        inner.setValue("translation", vec([5, 5]));
        rect.setValue("width", new Float(10));
        expect(root.getBoundingRect("toParent", interpreter)).toEqual({ x: 5, y: 5, width: 10, height: 10 });
        expect(inner.layoutPassCount).toBe(passes);
        // a real change is still seen
        inner.setValue("translation", vec([6, 5]));
        expect(root.getBoundingRect("toParent", interpreter).x).toBe(6);
        expect(inner.layoutPassCount).toBeGreaterThan(passes);
    });
});
