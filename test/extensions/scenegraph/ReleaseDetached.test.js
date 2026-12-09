const vm = require("vm");
const v8 = require("v8");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { Node, sgRoot, SGNodeFactory } = scenegraph;
const { BrsString, RoMessagePort, Interpreter } = core;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

const str = (s) => new BrsString(s);

/** Registers an observer of `target.fieldName`, attributed to `host` the way `observeField` does. */
function observe(target, fieldName, host) {
    const port = new RoMessagePort();
    const interpreter = new Interpreter();
    interpreter.environment.hostNode = host;
    target.addObserver(interpreter, "scoped", str(fieldName), port);
    interpreter.environment.hostNode = undefined;
    let count = 0;
    port.pushMessage = () => count++;
    return () => count;
}

function newScene() {
    const scene = SGNodeFactory.createNode("Scene");
    scene.setInitState("initialized");
    sgRoot.setScene(scene);
    return scene;
}

/** What the engine records for a focus taken on `node`. */
function focusOn(node) {
    sgRoot.setFocused(node);
    sgRoot.setChainOwner(node);
    sgRoot.setLastFocusTarget(node);
}

/**
 * The device probe: detached nodes observing a Scene field and a global field, every script reference
 * dropped, a collection, the fields written 5 times. A device calls back 0 times.
 */
function runProbe({ focused, release }) {
    const scene = newScene();
    const globalTarget = new Node([], "Node");
    globalTarget.setValue("payload", str("0"), false);
    const counters = [];
    (() => {
        const subtree = new Node([], "Group");
        for (let i = 0; i < 5; i++) {
            const ghost = new Node([], "Group");
            subtree.appendChildToParent(ghost);
            counters.push(observe(scene, "backgroundColor", ghost));
            counters.push(observe(globalTarget, "payload", ghost));
            if (focused) {
                focusOn(ghost);
            }
        }
    })();
    // No await: the engine's app thread is one job, and V8 keeps WeakRef targets for the whole job.
    const released = release ? sgRoot.releaseDetachedState() : undefined;
    gc();
    for (let i = 1; i <= 5; i++) {
        scene.setValue("backgroundColor", str(`0x00000${i}FF`));
        globalTarget.setValue("payload", str(String(i)));
    }
    return { calls: counters.reduce((sum, count) => sum + count(), 0), released };
}

describe("release of detached nodes at a scope boundary", () => {
    afterEach(() => {
        sgRoot.setFocused();
        sgRoot.releaseDetached = true;
    });

    test("without a release, dropped detached observers are retained for the job (the problem)", () => {
        expect(runProbe({ focused: false, release: false }).calls).toBeGreaterThan(0);
    });

    test("a dropped detached node that observes a Scene and a global field gets no callbacks", () => {
        const { calls, released } = runProbe({ focused: false, release: true });
        expect(calls).toBe(0);
        expect(released.hostsObserving).toBeGreaterThanOrEqual(0);
    });

    test("a dropped detached subtree whose nodes took focus gets no callbacks", () => {
        const { calls, released } = runProbe({ focused: true, release: true });
        expect(released.focusReleased).toBeGreaterThan(0);
        expect(calls).toBe(0);
        expect(sgRoot.focused).toBeUndefined();
    });

    test("BRS_RELEASE_DETACHED_DISABLE keeps the old behavior", () => {
        sgRoot.releaseDetached = false;
        const { calls, released } = runProbe({ focused: true, release: true });
        expect(released).toEqual({ focusReleased: 0, hostsReleased: 0, hostsObserving: 0 });
        expect(calls).toBeGreaterThan(0);
    });

    test("a referenced detached node keeps its focus pointers and its observers", () => {
        const scene = newScene();
        const ghost = new Node([], "Group");
        const count = observe(scene, "backgroundColor", ghost);
        focusOn(ghost);

        const released = sgRoot.releaseDetachedState();
        gc();

        expect(released.focusReleased).toBe(3); // focused, chainOwner and lastFocusTarget
        expect(sgRoot.focused).toBe(ghost);
        expect(sgRoot.chainOwner).toBe(ghost);
        expect(sgRoot.lastFocusTarget).toBe(ghost);
        scene.setValue("backgroundColor", str("0x112233FF"));
        expect(count()).toBe(1);
    });

    test("a weak pointer is replaced by a later focus", () => {
        newScene();
        const first = new Node([], "Group");
        const second = new Node([], "Group");
        focusOn(first);
        sgRoot.releaseDetachedState();
        sgRoot.setFocused(second);
        expect(sgRoot.focused).toBe(second);
        sgRoot.setFocused();
        expect(sgRoot.focused).toBeUndefined();
        expect(sgRoot.chainOwner).toBeUndefined();
    });

    test("focus on a node under the scene is untouched", () => {
        const scene = newScene();
        const child = new Node([], "Group");
        scene.appendChildToParent(child);
        focusOn(child);

        const released = sgRoot.releaseDetachedState();

        expect(released.focusReleased).toBe(0);
        expect(sgRoot.focused).toBe(child);
        expect(sgRoot.chainOwner).toBe(child);
        expect(sgRoot.lastFocusTarget).toBe(child);
    });

    test("observers of an attached host keep firing after a release and a collection", () => {
        const scene = newScene();
        const attached = new Node([], "Group");
        scene.appendChildToParent(attached);
        const count = observe(scene, "backgroundColor", attached);

        sgRoot.releaseDetachedState();
        gc();
        scene.setValue("backgroundColor", str("0x112233FF"));

        expect(count()).toBe(1);
    });

    test("the Leftovers node reports and releases", () => {
        newScene();
        const leftovers = SGNodeFactory.createNode("BrsLeftovers");
        leftovers.setValue("action", str("report"));
        const result = leftovers.getValueJS("result");
        expect(result.released).toEqual({
            focusReleased: 0,
            hostsReleased: expect.any(Number),
            hostsObserving: expect.any(Number),
        });
        leftovers.setValue("action", str("release"));
        expect(leftovers.getValueJS("result")).toHaveProperty("focusReleased", 0);
    });
});
