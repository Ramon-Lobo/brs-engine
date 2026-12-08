const brs = require("../../../packages/node/bin/brs.node");
const { Interpreter } = brs;
const { RoMessagePort, Int32 } = brs.types;

/**
 * `wait(timeout)` spins on its port until the timeout, so what one poll costs matters: the loop test and the
 * message-loop hooks share one clock read per poll.
 */
describe("roMessagePort wait polling", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("reads the clock once per poll", () => {
        const interpreter = new Interpreter();
        let polls = 0;
        interpreter.extensions.set("probe", { onMessageLoop: () => polls++ });
        const port = new RoMessagePort();
        const now = vi.spyOn(performance, "now");

        const result = port.getMethod("waitMessage").call(interpreter, new Int32(15));

        expect(result).toBe(brs.types.BrsInvalid.Instance);
        expect(polls).toBeGreaterThan(1);
        // one read before the first poll, one after each poll (which is also the next loop test)
        expect(now.mock.calls.length).toBeLessThanOrEqual(polls + 1);
    });

    test("returns a queued event at once", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        const event = new brs.types.BrsString("x");
        Object.setPrototypeOf(event, brs.types.BrsEvent.prototype);
        port.pushMessage(event);
        expect(port.getMethod("waitMessage").call(interpreter, new Int32(1000))).toBe(event);
    });

    test("waits about the requested time and then returns invalid", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        const start = performance.now();
        expect(port.getMethod("waitMessage").call(interpreter, new Int32(20))).toBe(brs.types.BrsInvalid.Instance);
        const elapsed = performance.now() - start;
        expect(elapsed).toBeGreaterThanOrEqual(19);
        expect(elapsed).toBeLessThan(500);
    });
});

/**
 * A `wait()` that finds nothing sleeps a moment between polls instead of spinning, so an idle Task thread no
 * longer burns a core; an event that arrives is still seen within that moment.
 */
describe("roMessagePort wait idles between polls", () => {
    test("an empty wait polls far fewer times than a spin would", () => {
        const interpreter = new Interpreter();
        let polls = 0;
        interpreter.extensions.set("probe", { onMessageLoop: () => polls++ });
        const port = new RoMessagePort();
        port.getMethod("waitMessage").call(interpreter, new Int32(50));
        // 50 ms at one poll per ~0.2 ms is at most a few hundred; a spin does tens of thousands
        expect(polls).toBeLessThan(1000);
    });

    test("an event produced by a registered callback is returned within a few ms of appearing", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        const event = new brs.types.BrsString("x");
        Object.setPrototypeOf(event, brs.types.BrsEvent.prototype);
        const due = performance.now() + 15;
        let appearedAt = 0;
        port.registerCallback("probe", () => {
            if (performance.now() >= due && !appearedAt) {
                appearedAt = performance.now();
                return [event];
            }
            return [];
        });
        const got = port.getMethod("waitMessage").call(interpreter, new Int32(500));
        expect(got).toBe(event);
        expect(performance.now() - appearedAt).toBeLessThan(5);
        expect(appearedAt - due).toBeLessThan(10);
    });

    test("a wait does not overshoot its timeout by more than a poll", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        for (const ms of [1, 3, 7]) {
            const start = performance.now();
            port.getMethod("waitMessage").call(interpreter, new Int32(ms));
            const elapsed = performance.now() - start;
            expect(elapsed).toBeGreaterThanOrEqual(ms - 0.5);
            expect(elapsed).toBeLessThan(ms + 10);
        }
    });

    test("BrsDevice.idlePause sleeps for about the requested time and ignores zero", () => {
        const { BrsDevice } = brs;
        let start = performance.now();
        BrsDevice.idlePause(0);
        BrsDevice.idlePause(-1);
        expect(performance.now() - start).toBeLessThan(2);
        start = performance.now();
        BrsDevice.idlePause(8);
        expect(performance.now() - start).toBeGreaterThanOrEqual(7);
    });
});

/**
 * The port's queue dequeues in O(1): `Array.shift()` moves the whole backlog on every call, which made draining
 * a large backlog quadratic.
 */
describe("roMessagePort queue", () => {
    const { BrsEvent } = brs.types;
    const makeEvent = (n) => {
        const event = new brs.types.BrsString(String(n));
        Object.setPrototypeOf(event, BrsEvent.prototype);
        return event;
    };

    test("delivers events in order, across the compaction points", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        const events = Array.from({ length: 5000 }, (_, i) => makeEvent(i));
        events.forEach((e) => port.pushMessage(e));
        for (let i = 0; i < 3000; i++) {
            expect(port.getMethod("getMessage").call(interpreter)).toBe(events[i]);
        }
        // pushes after a partial drain still queue behind the rest
        const late = makeEvent("late");
        port.pushMessage(late);
        for (let i = 3000; i < 5000; i++) {
            expect(port.getMethod("getMessage").call(interpreter)).toBe(events[i]);
        }
        expect(port.getMethod("getMessage").call(interpreter)).toBe(late);
        expect(port.getMethod("getMessage").call(interpreter)).toBe(brs.types.BrsInvalid.Instance);
    });

    test("peekMessage leaves the head queued", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        const a = makeEvent("a");
        const b = makeEvent("b");
        port.pushMessage(a);
        port.pushMessage(b);
        expect(port.getMethod("peekMessage").call(interpreter)).toBe(a);
        expect(port.getMethod("peekMessage").call(interpreter)).toBe(a);
        expect(port.getMethod("getMessage").call(interpreter)).toBe(a);
        expect(port.getMethod("peekMessage").call(interpreter)).toBe(b);
    });

    test("drainMessages takes the matching events in order and keeps the others queued in order", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        const events = Array.from({ length: 10 }, (_, i) => makeEvent(i));
        events.forEach((e) => port.pushMessage(e));
        port.getMethod("getMessage").call(interpreter); // events[0] is gone already
        const even = port.drainMessages((e) => Number(e.value) % 2 === 0);
        expect(even).toEqual([events[2], events[4], events[6], events[8]]);
        const rest = [];
        for (let m = port.getMethod("getMessage").call(interpreter); m !== brs.types.BrsInvalid.Instance; ) {
            rest.push(m);
            m = port.getMethod("getMessage").call(interpreter);
        }
        expect(rest).toEqual([events[1], events[3], events[5], events[7], events[9]]);
    });

    test("draining a large backlog is not quadratic", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        const event = makeEvent("x");
        const n = 300000;
        for (let i = 0; i < n; i++) {
            port.pushMessage(event);
        }
        const start = performance.now();
        for (let i = 0; i < n; i++) {
            port.getMethod("getMessage").call(interpreter);
        }
        // O(1) dequeue: well under a second (shift() on a backlog this size takes tens of seconds)
        expect(performance.now() - start).toBeLessThan(3000);
    });

    test("detach discards what is queued", () => {
        const interpreter = new Interpreter();
        const port = new RoMessagePort();
        port.pushMessage(makeEvent(1));
        port.detach();
        expect(port.getMethod("getMessage").call(interpreter)).toBe(brs.types.BrsInvalid.Instance);
    });
});
