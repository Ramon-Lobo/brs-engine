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
