const vm = require("vm");
const v8 = require("v8");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { Node, sgRoot, SGNodeFactory } = scenegraph;
const { BrsString, RoMessagePort, Interpreter } = core;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

/** WeakRef targets stay alive until the current job ends, so give the loop a turn before collecting. */
async function collect() {
    for (let i = 0; i < 2; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        gc();
    }
}

/** Registers an observer of `target.fieldName`, attributed to `host` the way `observeField` does. */
function observe(target, mode, fieldName, host, observer = new RoMessagePort()) {
    const interpreter = new Interpreter();
    interpreter.environment.hostNode = host;
    target.addObserver(interpreter, mode, new BrsString(fieldName), observer);
    // The record keeps the interpreter, and the interpreter's environment would keep `host`: in a running
    // app the host is reset between calls, so reset it here too.
    interpreter.environment.hostNode = undefined;
    return observer;
}

function makeTarget() {
    const target = new Node([], "Node");
    target.setValue("payload", new BrsString("0"), false);
    return target;
}

function fire(target, value) {
    target.setValue("payload", new BrsString(value));
}

/** Makes `port` record `label` into `order` when it is notified. */
function record(port, order, label) {
    port.pushMessage = () => order.push(label);
    return port;
}

describe("observer records hold their subscriber weakly", () => {
    test("an observer fires while its subscriber is referenced, through a collection", async () => {
        const target = makeTarget();
        const subscriber = new Node([], "Group");
        const port = observe(target, "scoped", "payload", subscriber);

        await collect();
        fire(target, "1");

        expect(port.drainMessages(() => true)).toHaveLength(1);
        expect(subscriber).toBeDefined();
    });

    test("an observer on the subscriber's own field survives a collection", async () => {
        const target = makeTarget();
        const port = observe(target, "unscoped", "payload", target);

        await collect();
        fire(target, "1");

        expect(port.drainMessages(() => true)).toHaveLength(1);
    });

    test("the subscriber is collected once its last reference goes, and the observer is dropped", async () => {
        const target = makeTarget();
        const order = [];
        let ref;
        (() => {
            const subscriber = new Node([], "Group");
            ref = new WeakRef(subscriber);
            observe(target, "scoped", "payload", subscriber, record(new RoMessagePort(), order, "gone"));
            observe(target, "unscoped", "payload", subscriber, record(new RoMessagePort(), order, "gone-unscoped"));
        })();
        const survivor = new Node([], "Group");
        observe(target, "scoped", "payload", survivor, record(new RoMessagePort(), order, "survivor"));

        await collect();
        expect(ref.deref()).toBeUndefined();

        fire(target, "1");
        expect(order).toEqual(["survivor"]);
        // the dead records are forgotten, the live one is kept
        fire(target, "2");
        expect(order).toEqual(["survivor", "survivor"]);
        expect(target.resolveField("payload").isObserved()).toBe(true);
        expect(survivor).toBeDefined();
    });

    test("a field whose only observers died is no longer observed after the next change", async () => {
        const target = makeTarget();
        (() => observe(target, "scoped", "payload", new Node([], "Group")))();

        await collect();
        fire(target, "1");

        expect(target.resolveField("payload").isObserved()).toBe(false);
    });
});

describe("observer bookkeeping and dispatch order", () => {
    test("scoped observers of one subscriber stay grouped, in registration order", () => {
        const target = makeTarget();
        const order = [];
        const a = new Node([], "Group");
        const b = new Node([], "Group");
        observe(target, "scoped", "payload", a, record(new RoMessagePort(), order, "a1"));
        observe(target, "scoped", "payload", b, record(new RoMessagePort(), order, "b1"));
        observe(target, "scoped", "payload", a, record(new RoMessagePort(), order, "a2"));

        fire(target, "1");

        expect(order).toEqual(["a1", "a2", "b1"]);
    });

    test("permanent, unscoped and scoped observers all fire", () => {
        const target = makeTarget();
        const order = [];
        const host = new Node([], "Group");
        observe(target, "unscoped", "payload", host, record(new RoMessagePort(), order, "unscoped"));
        observe(target, "scoped", "payload", host, record(new RoMessagePort(), order, "scoped"));

        fire(target, "1");

        expect(order.sort()).toEqual(["scoped", "unscoped"]);
    });

    test("removeScopedObservers drops only that subscriber's observers", () => {
        const target = makeTarget();
        const order = [];
        const a = new Node([], "Group");
        const b = new Node([], "Group");
        observe(target, "scoped", "payload", a, record(new RoMessagePort(), order, "a"));
        observe(target, "scoped", "payload", b, record(new RoMessagePort(), order, "b"));

        target.resolveField("payload").removeScopedObservers(a);
        fire(target, "1");

        expect(order).toEqual(["b"]);
    });

    test("removeUnscopedObservers and clearObservers leave nothing observed", () => {
        const target = makeTarget();
        const host = new Node([], "Group");
        const field = target.resolveField("payload");
        observe(target, "unscoped", "payload", host);
        field.removeUnscopedObservers();
        expect(field.isObserved()).toBe(false);

        observe(target, "scoped", "payload", host);
        field.clearObservers();
        expect(field.isObserved()).toBe(false);
    });

    test("port observers are still attributed to the node that registered them", () => {
        const target = makeTarget();
        const watcher = new Node([], "WatcherTask");
        const bystander = new Node([], "OtherTask");
        observe(target, "scoped", "payload", watcher);
        observe(target, "unscoped", "payload", watcher);

        const field = target.resolveField("payload");
        expect(field.isPortObserved(watcher)).toBe(true);
        expect(field.isPortObserved(bystander)).toBe(false);
        expect(field.getObserversWithPort(watcher)).toHaveLength(2);
        expect(field.getObserversWithPort(bystander)).toHaveLength(0);
    });
});

describe("WeakRef targets are released inside a blocking job", () => {
    test("processScenePass ends V8's keep-alive of WeakRef targets", () => {
        sgRoot.setScene(SGNodeFactory.createNode("Scene"));
        let ref;
        (() => {
            ref = new WeakRef({ big: new Array(1000).fill(1) });
        })();
        // Same synchronous job: V8 keeps the target until a microtask checkpoint, which the pass performs.
        sgRoot.processScenePass();
        gc();
        expect(ref.deref()).toBeUndefined();
    });
});
