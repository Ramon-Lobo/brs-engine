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
        sgRoot.releaseGcThreshold = 500;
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
        expect(released).toEqual({ focusReleased: 0, hostsReleased: 0, hostsObserving: 0, collected: false });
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
            collected: expect.any(Boolean),
        });
        leftovers.setValue("action", str("release"));
        expect(leftovers.getValueJS("result")).toHaveProperty("focusReleased", 0);
    });
});

describe("the collection a release runs once many observing nodes are alive", () => {
    /** Drops `count` detached nodes that each observe a Scene field, and returns what they were called back. */
    function dropHosts(scene, count) {
        const counters = [];
        (() => {
            for (let i = 0; i < count; i++) {
                counters.push(observe(scene, "backgroundColor", new Node([], "Group")));
            }
        })();
        return () => counters.reduce((sum, calls) => sum + calls(), 0);
    }

    beforeEach(() => {
        sgRoot.releaseGcThreshold = 1;
        sgRoot.releaseDetachedState(); // what earlier tests left alive is the baseline now
    });

    afterEach(() => {
        sgRoot.releaseDetached = true;
        sgRoot.releaseGcThreshold = 500;
    });

    test("frees the nodes a scope dropped without the caller collecting", () => {
        const scene = newScene();
        sgRoot.releaseGcThreshold = 50;
        const calls = dropHosts(scene, 60);

        const released = sgRoot.releaseDetachedState(); // no gc() here: the release asks for the collection

        expect(released.collected).toBe(true);
        expect(released.hostsReleased).toBeGreaterThanOrEqual(60);
        scene.setValue("backgroundColor", str("0x010203FF"));
        expect(calls()).toBe(0);
    });

    test("does not collect below the threshold, and then leaves the nodes to V8", () => {
        const scene = newScene();
        sgRoot.releaseGcThreshold = 50;
        dropHosts(scene, 10);

        expect(sgRoot.releaseDetachedState().collected).toBe(false);
    });

    test("counts against what the last collection left, not against zero", () => {
        const scene = newScene();
        sgRoot.releaseGcThreshold = 50;
        const kept = [];
        for (let i = 0; i < 60; i++) {
            const host = new Node([], "Group");
            kept.push(host);
            observe(scene, "backgroundColor", host);
        }
        expect(sgRoot.releaseDetachedState().collected).toBe(true); // 60 more than before
        expect(sgRoot.releaseDetachedState().collected).toBe(false); // the same 60 still alive: nothing new
        expect(kept.length).toBe(60);
    });

    test("a threshold of 0 never collects", () => {
        const scene = newScene();
        sgRoot.releaseGcThreshold = 0;
        dropHosts(scene, 60);

        expect(sgRoot.releaseDetachedState().collected).toBe(false);
    });

    test("nodes that are still referenced survive the collection and keep their observers", () => {
        const scene = newScene();
        sgRoot.releaseGcThreshold = 50;
        const attached = new Node([], "Group");
        scene.appendChildToParent(attached);
        const count = observe(scene, "backgroundColor", attached);
        dropHosts(scene, 60);

        expect(sgRoot.releaseDetachedState().collected).toBe(true);
        scene.setValue("backgroundColor", str("0x040506FF"));
        expect(count()).toBe(1);
    });
});
