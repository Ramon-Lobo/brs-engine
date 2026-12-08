import { BrsComponent } from "./BrsComponent";
import { BrsValue, ValueKind, BrsBoolean, BrsInvalid } from "../BrsType";
import { Callable, StdlibArgument } from "../Callable";
import { Interpreter } from "../../interpreter";
import { BrsType, isBrsNumber } from "..";
import { Unboxable } from "../Boxing";
import { IfToStr } from "../interfaces/IfToStr";

export class RoBoolean extends BrsComponent implements BrsValue, Unboxable {
    readonly kind = ValueKind.Object;
    private intrinsic: BrsBoolean = BrsBoolean.False;

    public getValue(): boolean {
        return this.intrinsic.toBoolean();
    }

    constructor(initialValue: BrsBoolean) {
        super("roBoolean");

        if (initialValue instanceof BrsBoolean) {
            this.intrinsic = initialValue;
        }
    }

    /** Built on the first method/interface lookup, once per class: the methods are shared by every instance. */
    protected buildMethods() {
        this.registerMethods({
            ifBoolean: [this.getBoolean, this.setBoolean],
            ifToStr: [IfToStr.toStr()],
        });
    }

    unbox() {
        return this.intrinsic;
    }

    copy() {
        return new RoBoolean(this.intrinsic);
    }

    equalTo(other: BrsType): BrsBoolean {
        if (other instanceof RoBoolean) {
            return BrsBoolean.from(other.getValue() === this.getValue());
        } else if (isBrsNumber(other) || other instanceof BrsBoolean) {
            return BrsBoolean.from(other.toBoolean() === this.intrinsic.toBoolean());
        }

        return BrsBoolean.False;
    }

    toString(_parent?: BrsType): string {
        return this.intrinsic.toString();
    }

    toBoolean(): boolean {
        return this.intrinsic.toBoolean();
    }

    fromBoolean(value: boolean) {
        this.intrinsic = BrsBoolean.from(value);
    }

    // -------------- ifBoolean -------------- //

    private get getBoolean(): Callable {
        return new Callable("getBoolean", {
            signature: {
                args: [],
                returns: ValueKind.Boolean,
            },
            impl: function (this: RoBoolean, _: Interpreter) {
                return this.intrinsic;
            },
        });
    }

    private get setBoolean(): Callable {
        return new Callable("setBoolean", {
            signature: {
                args: [new StdlibArgument("value", ValueKind.Boolean)],
                returns: ValueKind.Void,
            },
            impl: function (this: RoBoolean, _, value: BrsBoolean) {
                this.intrinsic = value;
                return BrsInvalid.Instance;
            },
        });
    }
}
