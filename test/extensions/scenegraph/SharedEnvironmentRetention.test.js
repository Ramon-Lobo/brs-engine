const fs = require("fs");
const path = require("path");
const vm = require("vm");
const v8 = require("v8");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { getComponentDefinitionMap, setupInterpreterWithSubEnvs, sgRoot, SGNodeFactory, createNode } = scenegraph;
const { BrsDevice, Interpreter, BrsString, Int32 } = core;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

/** WeakRef targets stay alive until the current job ends, so give the loop a turn before collecting. */
async function collect() {
    for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        gc();
    }
}

/**
 * A component definition owns one Environment shared by every instance of the type. Running init, callFunc,
 * onKeyEvent or an observer in it used to leave the last instance as its host node and `m`, so the last
 * instance of each type kept its whole (removed) tree alive.
 */
describe("a component definition's environment does not keep the last instance that ran in it", () => {
    const files = {
        "pkg:/components/Leaf.xml": `<component name="Leaf" extends="Group">
    <interface>
        <field id="value" type="integer" value="0" onChange="onValue" />
        <field id="label" type="string" value="" />
        <function name="bump" />
        <function name="watchSelf" />
    </interface>
    <script type="text/brightscript"><![CDATA[
    sub init()
        m.payload = { data: [1, 2, 3] }
    end sub
    sub onValue()
        m.seen = m.top.value
    end sub
    function bump(n as integer) as integer
        m.top.value = m.top.value + n
        return m.top.value
    end function
    sub watchSelf()
        m.top.observeFieldScoped("label", "onLabel")
    end sub
    sub onLabel(event as object)
        m.lastLabel = event.getData()
    end sub
    ]]></script>
</component>`,
        "pkg:/components/Branch.xml": `<component name="Branch" extends="Group">
    <interface>
        <field id="total" type="integer" value="0" />
        <function name="sumAll" />
        <function name="watch" />
        <function name="onKeyEvent" />
    </interface>
    <children>
        <Leaf id="a" />
        <Leaf id="b" />
    </children>
    <script type="text/brightscript"><![CDATA[
    sub init()
        m.a = m.top.findNode("a")
        m.b = m.top.findNode("b")
        m.a.observeField("value", "onLeaf")
        m.b.observeField("value", "onLeaf")
    end sub
    sub onLeaf(event as object)
        m.top.total = m.a.value + m.b.value
    end sub
    function sumAll() as integer
        return m.a.callFunc("bump", 1) + m.b.callFunc("bump", 2)
    end function
    sub watch()
        m.b.observeFieldScoped("label", "onLabelChange")
    end sub
    sub onLabelChange(event as object)
        m.top.total = 99
    end sub
    ]]></script>
</component>`,
    };

    let interpreter;

    beforeAll(() => {
        // Video builds labels/posters from the common: volume; mount it once.
        const commonZip = fs.readFileSync(path.join(__dirname, "../../../packages/scenegraph/assets/common.zip"));
        BrsDevice.fileSystem.setup(commonZip.buffer, new ArrayBuffer(1024 * 1024), new ArrayBuffer(1024 * 1024));
    });

    function createMockFS() {
        return {
            existsSync: vi.fn(() => true),
            findSync: vi.fn((_dir, ext) => (ext === "xml" ? Object.keys(files).filter((f) => f.endsWith(".xml")) : [])),
            readFileSync: vi.fn((path) => files[path] ?? ""),
            readProtectedSource: vi.fn(() => undefined),
        };
    }

    function callFunc(node, name, ...args) {
        return node.callFunction(interpreter, new BrsString(name), undefined, ...args);
    }

    beforeEach(() => {
        const components = getComponentDefinitionMap(createMockFS());
        interpreter = new Interpreter();
        setupInterpreterWithSubEnvs(interpreter, components, new Map());
        sgRoot.setInterpreter(interpreter);
        sgRoot.setNodeDefMap(components);
        sgRoot.setScene(SGNodeFactory.createNode("Scene"));
    });

    /** Builds a tree under the scene that has run init, callFunc and observers, then removes it. */
    function buildAndDropTree(refs, count) {
        const scene = sgRoot.scene;
        for (let i = 0; i < count; i++) {
            const branch = createNode("Branch", interpreter);
            branch.setValue("id", new BrsString(`b${i}`), false);
            scene.appendChildToParent(branch);
            expect(callFunc(branch, "sumAll").getValue()).toBe(3);
            callFunc(branch, "watch");
            const a = branch.getNodeChildren()[0];
            callFunc(a, "watchSelf");
            a.setValue("label", new BrsString("x"));
            refs.push(new WeakRef(branch), new WeakRef(a));
        }
        scene.removeChildrenAtIndex(0, scene.getNodeChildren().length);
    }

    test("the environment itself carries no host node or m after the calls", () => {
        const refs = [];
        buildAndDropTree(refs, 2);
        for (const name of ["branch", "leaf"]) {
            const env = sgRoot.nodeDefMap.get(name).environment;
            expect(env.hostNode).toBeUndefined();
        }
    });

    test("removed trees are collected, not kept by the last instance of each component type", async () => {
        const refs = [];
        buildAndDropTree(refs, 4);

        await collect();

        expect(refs.length).toBe(8);
        expect(refs.filter((r) => r.deref() !== undefined)).toHaveLength(0);
    });

    test("live heap after a removed tree is back near the baseline, not holding the tree", async () => {
        const refs = [];
        buildAndDropTree(refs, 1); // warm up lazy component setup and caches
        await collect();
        const before = v8.getHeapStatistics().used_heap_size;

        buildAndDropTree(refs, 150);
        await collect();
        const after = v8.getHeapStatistics().used_heap_size;

        // 150 trees of 3 custom nodes each retain several MB if the last instance pins one; collected, the
        // growth is only noise.
        expect(after - before).toBeLessThan(3 * 1024 * 1024);
        expect(refs.filter((r) => r.deref() !== undefined)).toHaveLength(0);
    });

    test("the next tree still gets correct callFunc and observer semantics", async () => {
        const refs = [];
        buildAndDropTree(refs, 2);
        await collect();

        const scene = sgRoot.scene;
        const one = createNode("Branch", interpreter);
        const two = createNode("Branch", interpreter);
        scene.appendChildToParent(one);
        scene.appendChildToParent(two);
        callFunc(one, "sumAll");
        callFunc(two, "sumAll");
        one.getNodeChildren()[0].setValue("value", new Int32(10));
        two.getNodeChildren()[1].setValue("value", new Int32(20));
        // each observer ran with its own component's m
        expect(one.getValue("total").getValue()).toBe(10 + 2);
        expect(two.getValue("total").getValue()).toBe(1 + 20);
    });

    test("the root's media singletons do not keep the last Video or Audio node's tree", async () => {
        const refs = [];
        (() => {
            const group = SGNodeFactory.createNode("Group");
            const video = SGNodeFactory.createNode("Video");
            const audio = SGNodeFactory.createNode("Audio");
            group.appendChildToParent(video);
            group.appendChildToParent(audio);
            sgRoot.scene.appendChildToParent(group);
            sgRoot.scene.removeChildrenAtIndex(0, sgRoot.scene.getNodeChildren().length);
            refs.push(new WeakRef(group), new WeakRef(video), new WeakRef(audio));
        })();

        await collect();

        expect(refs.map((r) => r.deref() !== undefined)).toEqual([false, false, false]);
    });
});
