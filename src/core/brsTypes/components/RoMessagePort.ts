import { BrsValue, ValueKind, BrsInvalid, BrsBoolean, isInvalid } from "../BrsType";
import { BrsComponent } from "./BrsComponent";
import { BrsEvent, BrsType } from "..";
import { Callable, StdlibArgument } from "../Callable";
import { DebugMode, Interpreter } from "../../interpreter";
import { Int32 } from "../Int32";
import { DebugCommand } from "../../common";
import { BrsDevice } from "../../device/BrsDevice";
import { sweepIdleTints } from "./TintCache";

/** How long a `wait()` poll that found nothing sleeps before it polls again (see `BrsDevice.idlePause`). */
const IdlePauseMs = 0.2;

/** Sentinel passed as the callback `wait` argument for a non-blocking poll (`GetMessage`/`PeekMessage`).
 *  Distinct from `0`, which by convention (see `wait()` below) means "block indefinitely". */
export const PORT_NO_WAIT = -1;

/**
 * FIFO of events with O(1) amortized dequeue. `Array.shift()` moves the whole backlog on every call once the array
 * is large (a Task that cannot keep up with a field that fires on every statement, as code coverage does), which
 * made draining a backlog of N events cost N squared.
 */
class EventQueue {
    private items: BrsEvent[] = [];
    private head = 0;

    get length(): number {
        return this.items.length - this.head;
    }

    push(event: BrsEvent) {
        this.items.push(event);
    }

    /** The oldest event, which stays queued. */
    peek(): BrsEvent | undefined {
        return this.items[this.head];
    }

    shift(): BrsEvent | undefined {
        if (this.head >= this.items.length) {
            return undefined;
        }
        const event = this.items[this.head];
        this.items[this.head++] = undefined as unknown as BrsEvent;
        if (this.head === this.items.length) {
            this.items.length = 0;
            this.head = 0;
        } else if (this.head >= 1024 && this.head * 2 >= this.items.length) {
            // Half of the array is consumed slots: drop them once, not on every call
            this.items.splice(0, this.head);
            this.head = 0;
        }
        return event;
    }

    clear() {
        this.items.length = 0;
        this.head = 0;
    }

    /** Removes and returns, in order, the events matching the predicate; the rest stay queued in order. */
    drain(predicate: (event: BrsEvent) => boolean): BrsEvent[] {
        const drained: BrsEvent[] = [];
        const kept: BrsEvent[] = [];
        for (let i = this.head; i < this.items.length; i++) {
            (predicate(this.items[i]) ? drained : kept).push(this.items[i]);
        }
        if (drained.length > 0) {
            this.items = kept;
            this.head = 0;
        }
        return drained;
    }
}

export class RoMessagePort extends BrsComponent implements BrsValue {
    readonly kind = ValueKind.Object;
    private readonly messageQueue: EventQueue;
    private readonly callbackQueue: Function[];
    private readonly callbackMap: Map<string, Function>;
    /** No longer reachable by any script (see `detach`): pushed messages are dropped. */
    private detached = false;

    constructor() {
        super("roMessagePort");
        this.registerMethods({
            ifMessagePort: [this.waitMessage, this.getMessage, this.peekMessage],
        });
        this.messageQueue = new EventQueue();
        this.callbackQueue = [];
        this.callbackMap = new Map();
    }

    pushMessage(object: BrsEvent) {
        if (!this.detached) {
            this.messageQueue.push(object);
        }
    }

    /**
     * Marks the port as unreachable by any script, discarding what it holds and dropping every
     * later message, so a registration still pointing at it can't accumulate events nobody reads.
     */
    detach() {
        this.detached = true;
        this.messageQueue.clear();
    }

    /** Whether the port was detached, so a message built for it would be dropped. */
    isDetached() {
        return this.detached;
    }

    /**
     * Removes and returns the queued events matching the predicate, preserving their order.
     * Events not matching stay queued.
     */
    drainMessages(predicate: (event: BrsEvent) => boolean): BrsEvent[] {
        return this.messageQueue.drain(predicate);
    }

    pushCallback(callback: Function) {
        this.callbackQueue.push(callback);
    }

    registerCallback(component: string, callback: Function, key: string = component) {
        this.addReference();
        this.callbackMap.set(key, callback);
    }

    unregisterCallback(component: string, key: string = component) {
        this.removeReference();
        this.callbackMap.delete(key);
    }

    asyncCancel() {
        this.callbackQueue.length = 0;
    }

    toString(parent?: BrsType): string {
        return "<Component: roMessagePort>";
    }

    equalTo(other: BrsType) {
        return BrsBoolean.False;
    }

    wait(interpreter: Interpreter, ms: number) {
        const loop = ms === 0;
        let now = performance.now();
        const timeout = ms + now;

        // One clock read per poll: the loop test and the hooks share it (this loop spins while it waits).
        for (; loop || now < timeout; now = performance.now()) {
            if (interpreter.debugMode === DebugMode.EXIT) {
                return BrsInvalid.Instance;
            }
            this.runMessageLoopHooks(interpreter, now);
            if (BrsDevice.appEndDue()) {
                return BrsInvalid.Instance;
            }
            const msg = this.getNextMessage();
            if (msg instanceof BrsEvent) {
                return msg;
            }
            this.updateMessageQueue(interpreter, ms);
            const inDebugSession = interpreter.debugMode !== DebugMode.NONE;
            const cmd = BrsDevice.checkBreakCommand(inDebugSession);
            if (cmd === DebugCommand.BREAK || cmd === DebugCommand.EXIT) {
                if (cmd === DebugCommand.EXIT) {
                    interpreter.debugMode = DebugMode.EXIT;
                } else if (interpreter.debugMode === DebugMode.NONE) {
                    interpreter.debugMode = DebugMode.DEBUG;
                }
                return BrsInvalid.Instance;
            }
            if (this.messageQueue.length === 0 && this.callbackQueue.length === 0) {
                // Nothing arrived this poll: sleep a moment instead of spinning until the timeout
                BrsDevice.idlePause(loop ? IdlePauseMs : Math.min(IdlePauseMs, timeout - now));
            }
        }
        return BrsInvalid.Instance;
    }

    /** Lets extensions run work deferred to the message loop, so its events are seen this pass. */
    private runMessageLoopHooks(interpreter: Interpreter, now: number = performance.now()) {
        BrsDevice.onMessageLoop();
        sweepIdleTints(now);
        for (const ext of interpreter.extensions.values()) {
            ext.onMessageLoop?.(interpreter);
        }
    }

    private updateMessageQueue(interpreter?: Interpreter, wait?: number) {
        BrsDevice.refreshExtVolume();
        if (this.callbackMap.size > 0) {
            for (const [_, callback] of this.callbackMap.entries()) {
                const events = callback(interpreter, wait);
                // Runs on every poll of the busy loop: push in place, never build a filtered copy
                for (const event of events) {
                    if (event instanceof BrsEvent) {
                        this.messageQueue.push(event);
                    }
                }
            }
        }
    }

    private getNextMessage() {
        if (this.messageQueue.length > 0) {
            return this.messageQueue.shift();
        } else if (this.callbackQueue.length > 0) {
            const callback = this.callbackQueue.shift();
            if (typeof callback === "function") {
                return callback();
            }
        }
        return BrsInvalid.Instance;
    }

    // ifMessagePort ------------------------------------------------------------------------------------

    /** Waits until an event object is available or timeout milliseconds have passed. */
    private readonly waitMessage = new Callable("waitMessage", {
        signature: {
            args: [new StdlibArgument("timeout", ValueKind.Int32)],
            returns: ValueKind.Object,
        },
        impl: (interpreter: Interpreter, timeout: Int32) => {
            return this.wait(interpreter, timeout.getValue());
        },
    });

    /** If an event object is available, it is returned. Otherwise invalid is returned. */
    private readonly getMessage = new Callable("getMessage", {
        signature: {
            args: [],
            returns: ValueKind.Dynamic,
        },
        impl: (interpreter: Interpreter) => {
            this.runMessageLoopHooks(interpreter);
            this.updateMessageQueue(interpreter, PORT_NO_WAIT);
            return this.getNextMessage();
        },
    });

    /** Similar to GetMessage() but the returned object (if not invalid) remains in the message queue. */
    private readonly peekMessage = new Callable("peekMessage", {
        signature: {
            args: [],
            returns: ValueKind.Dynamic,
        },
        impl: (interpreter: Interpreter) => {
            this.runMessageLoopHooks(interpreter);
            this.updateMessageQueue(interpreter, PORT_NO_WAIT);
            if (this.messageQueue.length > 0) {
                return this.messageQueue.peek() as BrsEvent;
            }
            if (this.callbackQueue.length > 0) {
                const callback = this.callbackQueue.shift();
                if (typeof callback === "function") {
                    const msg = callback();
                    if (!isInvalid(msg)) {
                        this.messageQueue.push(msg);
                        return msg;
                    }
                }
            }
            return BrsInvalid.Instance;
        },
    });
}
