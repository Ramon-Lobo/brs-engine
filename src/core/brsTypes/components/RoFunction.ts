import { BrsComponent } from "./BrsComponent";
import { BrsValue, ValueKind, BrsBoolean, BrsInvalid } from "../BrsType";
import { Callable, StdlibArgument } from "../Callable";
import { Interpreter } from "../../interpreter";
import { BrsType } from "..";
import { Unboxable } from "../Boxing";
import { IfToStr } from "../interfaces/IfToStr";

export class RoFunction extends BrsComponent implements BrsValue, Unboxable {
    readonly kind = ValueKind.Object;
    private intrinsic: Callable;

    public getValue(): Callable {
        return this.intrinsic;
    }

    constructor(sub: Callable) {
        super("roFunction");

        this.intrinsic = sub ?? new Callable(undefined);
    }

    /** Built on the first method/interface lookup, once per class: the methods are shared by every instance. */
    protected buildMethods() {
        this.registerMethods({
            ifFunction: [this.getSub, this.setSub],
            ifToStr: [IfToStr.toStr(/[<>]/g)],
        });
    }

    unbox() {
        return this.intrinsic;
    }

    copy() {
        return new RoFunction(this.intrinsic);
    }

    equalTo(other: BrsType): BrsBoolean {
        return BrsBoolean.False;
    }

    toString(_parent?: BrsType): string {
        return this.intrinsic.toString();
    }

    private get getSub(): Callable {
        return new Callable("getSub", {
            signature: {
                args: [],
                returns: ValueKind.Callable,
            },
            impl: function (this: RoFunction, _: Interpreter) {
                return this.intrinsic;
            },
        });
    }

    private get setSub(): Callable {
        return new Callable("setSub", {
            signature: {
                args: [new StdlibArgument("value", ValueKind.Callable)],
                returns: ValueKind.Void,
            },
            impl: function (this: RoFunction, _interpreter, value: Callable) {
                this.intrinsic = value;
                return BrsInvalid.Instance;
            },
        });
    }
}
