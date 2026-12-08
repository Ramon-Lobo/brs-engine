import { BrsBoolean, BrsInvalid, ValueKind, BrsType, Int32, toIntegerArg } from "..";
import { BrsCollection, BrsComponent, BrsIterable } from "../components/BrsComponent";
import { BrsDevice } from "../../device/BrsDevice";
import { Interpreter } from "../../interpreter";
import { Callable, StdlibArgument } from "../Callable";
import { MemberStore } from "../Boxing";
import { RuntimeError, RuntimeErrorDetail } from "../../error/BrsError";

/**
 * BrightScript Interface ifArray
 * https://developer.roku.com/docs/references/brightscript/interfaces/ifarray.md
 *
 * Each method is a static getter that builds a method-style Callable: its implementation receives
 * the component as `this` (see `Callable.isMethodStyle`), so one Callable serves every instance of
 * the class that registers it.
 */
export class IfArray {
    static get peek(): Callable {
        return new Callable("peek", {
            signature: {
                args: [],
                returns: ValueKind.Dynamic,
            },
            impl: function (this: BrsComponent & BrsArray, _: Interpreter) {
                return this.getValue().at(-1) ?? BrsInvalid.Instance;
            },
        });
    }

    static get pop(): Callable {
        return new Callable("pop", {
            signature: {
                args: [],
                returns: ValueKind.Dynamic,
            },
            impl: function (this: BrsComponent & BrsArray, _: Interpreter) {
                return this.remove(this.tail()) || BrsInvalid.Instance;
            },
        });
    }

    static get push(): Callable {
        return new Callable("push", {
            signature: {
                args: [new StdlibArgument("talue", ValueKind.Dynamic)],
                returns: ValueKind.Void,
            },
            impl: function (this: BrsComponent & BrsArray, interpreter: Interpreter, tvalue: BrsType) {
                const elements = this.getValue();
                if (this.resizable || elements.length < this.maxSize) {
                    this.add(tvalue, true, "add");
                } else {
                    BrsDevice.stderr.write(
                        `warning,BRIGHTSCRIPT: ERROR: ${this.getComponentName()}.Push: set ignored for index out of bounds on non-resizable array: ${interpreter.formatLocation()}`
                    );
                }
                return BrsInvalid.Instance;
            },
        });
    }

    static get shift(): Callable {
        return new Callable("shift", {
            signature: {
                args: [],
                returns: ValueKind.Dynamic,
            },
            impl: function (this: BrsComponent & BrsArray, _: Interpreter) {
                return this.remove(0) || BrsInvalid.Instance;
            },
        });
    }

    static get unshift(): Callable {
        return new Callable("unshift", {
            signature: {
                args: [new StdlibArgument("tvalue", ValueKind.Dynamic)],
                returns: ValueKind.Void,
            },
            impl: function (this: BrsComponent & BrsArray, interpreter: Interpreter, tvalue: BrsType) {
                const elements = this.getValue();
                if (this.resizable || elements.length < this.maxSize) {
                    this.add(tvalue, false, "add");
                } else {
                    BrsDevice.stderr.write(
                        `warning,BRIGHTSCRIPT: ERROR: ${this.getComponentName()}.Unshift: set ignored for index out of bounds on non-resizable array: ${interpreter.formatLocation()}`
                    );
                }
                return BrsInvalid.Instance;
            },
        });
    }

    static get delete(): Callable {
        return new Callable("delete", {
            signature: {
                args: [new StdlibArgument("index", ValueKind.Int32)],
                returns: ValueKind.Boolean,
            },
            impl: function (this: BrsComponent & BrsArray, _: Interpreter, index: Int32) {
                const idx = index.getValue();
                // A hole (an entry never set) is still an entry: deleting it succeeds.
                if (idx < 0 || idx >= this.getValue().length) {
                    return BrsBoolean.False;
                }
                this.remove(idx, true);
                return BrsBoolean.True;
            },
        });
    }

    static get count(): Callable {
        return new Callable("count", {
            signature: {
                args: [],
                returns: ValueKind.Int32,
            },
            impl: function (this: BrsComponent & BrsArray, _: Interpreter) {
                return new Int32(this.getValue().length);
            },
        });
    }

    static get clear(): Callable {
        return new Callable("clear", {
            signature: {
                args: [],
                returns: ValueKind.Void,
            },
            impl: function (this: BrsComponent & BrsArray, _: Interpreter) {
                this.clear();
                return BrsInvalid.Instance;
            },
        });
    }

    static get append(): Callable {
        return new Callable("append", {
            signature: {
                args: [new StdlibArgument("array", ValueKind.Object)],
                returns: ValueKind.Void,
            },
            impl: function (this: BrsComponent & BrsArray, interpreter: Interpreter, array: BrsComponent & BrsArray) {
                if (this.getComponentName() !== array.getComponentName()) {
                    BrsDevice.stderr.write(
                        `warning,BRIGHTSCRIPT: ERROR: ${this.getComponentName()}.Append: invalid parameter type ${array.getComponentName()}: ${interpreter.formatLocation()}`
                    );
                    return BrsInvalid.Instance;
                }
                const elem = this.getValue();
                if (this.resizable || elem.length + array.getValue().length <= this.maxSize) {
                    // don't copy "holes" where no value exists
                    const noGap: BrsType[] = [];
                    for (const element of array.getValue()) {
                        if (element) {
                            noGap.push(this.addChildRef ? this.addChildRef(element) : element);
                        }
                    }
                    elem.push(...noGap);
                    this.updateNext(true, 0);
                }
                return BrsInvalid.Instance;
            },
        });
    }
}

/**
 * Interface IfArrayGet
 * https://developer.roku.com/docs/references/brightscript/interfaces/ifarrayget.md
 */
export class IfArrayGet {
    static get getEntry(): Callable {
        return new Callable("getEntry", {
            signature: {
                args: [new StdlibArgument("index", ValueKind.Dynamic)],
                returns: ValueKind.Dynamic,
            },
            impl: function (this: BrsComponent & BrsCollection, interpreter: Interpreter, index: BrsType) {
                toIntegerArg(interpreter, index);
                return this.get(index);
            },
        });
    }
}

/**
 * Interface IfArraySet
 * https://developer.roku.com/docs/references/brightscript/interfaces/ifarrayset.md
 */
export class IfArraySet {
    static get setEntry(): Callable {
        return new Callable("setEntry", {
            signature: {
                args: [new StdlibArgument("index", ValueKind.Dynamic), new StdlibArgument("tvalue", ValueKind.Dynamic)],
                returns: ValueKind.Void,
            },
            impl: function (this: BrsComponent & BrsArray, interpreter: Interpreter, index: BrsType, tvalue: BrsType) {
                if (isWritableIndex(interpreter, this, index)) {
                    this.set(index, tvalue, false, "add");
                }
                return BrsInvalid.Instance;
            },
        });
    }
}

/** The first index past the 32-bit `Integer` range; growing an array to it runs a device out of memory. */
const outOfMemoryIndex = 2 ** 31;

/**
 * Whether a write (`c[i] = v` or `SetEntry`) at `index` goes ahead, as on a Roku device. A negative index, or one at
 * or past the capacity of a non-resizable array, is ignored with a warning; an index past the 32-bit range is out of
 * memory.
 * @param interpreter the interpreter running the write.
 * @param component the array, list or byte array written to.
 * @param index the index argument.
 * @returns true if the write goes ahead.
 */
export function isWritableIndex(
    interpreter: Interpreter,
    component: BrsComponent & { readonly resizable: boolean; readonly maxSize: number },
    index: BrsType
): boolean {
    const idx = toIntegerArg(interpreter, index);
    if (idx >= outOfMemoryIndex) {
        interpreter.addError(
            new RuntimeError(RuntimeErrorDetail.OutOfMemory, interpreter.location, interpreter.getBacktrace())
        );
    }
    let reason: string;
    if (idx < 0) {
        reason = "invalid index";
    } else if (!component.resizable && idx >= component.maxSize) {
        reason = "index out of bounds on non-resizable array";
    } else {
        return true;
    }
    BrsDevice.stderr.write(
        `warning,BRIGHTSCRIPT: ERROR: ${component.getComponentName()}.SetEntry: set ignored for ${reason}: ${interpreter.formatLocation()}`
    );
    return false;
}

export interface BrsArray extends BrsIterable {
    readonly resizable: boolean;
    readonly maxSize: number;

    getValue(): BrsType[];

    add(value: BrsType, toTail: boolean, store?: MemberStore): void;

    remove(index: number, keepPosition?: boolean): BrsType | undefined;

    clear(): void;

    updateNext(grow?: boolean, index?: number): void;

    tail(): number;

    addChildRef?: <T extends BrsType | undefined>(value: T, store?: MemberStore) => T;
}
