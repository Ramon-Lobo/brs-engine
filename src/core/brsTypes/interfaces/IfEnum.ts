import { BrsBoolean, BrsInvalid, ValueKind } from "..";
import { BrsIterable } from "../components/BrsComponent";
import { Interpreter } from "../../interpreter";
import { Callable } from "../Callable";

/**
 * BrightScript Interface ifEnum
 * https://developer.roku.com/docs/references/brightscript/interfaces/ifenum.md
 *
 * Each method is a static getter that builds a method-style Callable: its implementation receives
 * the component as `this` (see `Callable.isMethodStyle`), so one Callable serves every instance of
 * the class that registers it.
 */
export class IfEnum {
    /** Checks whether the array contains no elements. */
    static get isEmpty(): Callable {
        return new Callable("isEmpty", {
            signature: {
                args: [],
                returns: ValueKind.Boolean,
            },
            impl: function (this: BrsIterable, _: Interpreter) {
                return BrsBoolean.from(this.getElements().length === 0);
            },
        });
    }

    /** Checks whether the current position is not past the end of the enumeration. */
    static get isNext(): Callable {
        return new Callable("isNext", {
            signature: {
                args: [],
                returns: ValueKind.Boolean,
            },
            impl: function (this: BrsIterable, _: Interpreter) {
                return this.hasNext();
            },
        });
    }

    /** Resets the current position to the first element of the enumeration. */
    static get reset(): Callable {
        return new Callable("reset", {
            signature: {
                args: [],
                returns: ValueKind.Void,
            },
            impl: function (this: BrsIterable, _: Interpreter) {
                this.resetNext();
                return BrsInvalid.Instance;
            },
        });
    }

    /** Increments the position of an enumeration. */
    static get next(): Callable {
        return new Callable("next", {
            signature: {
                args: [],
                returns: ValueKind.Dynamic,
            },
            impl: function (this: BrsIterable, _: Interpreter) {
                return this.getNext() ?? BrsInvalid.Instance;
            },
        });
    }
}
