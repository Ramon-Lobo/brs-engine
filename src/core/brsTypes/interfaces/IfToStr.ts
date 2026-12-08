import {
    BrsInvalid,
    BrsString,
    Callable,
    isBoxedNumber,
    isComparable,
    RoBoolean,
    RoInvalid,
    RoString,
    StdlibArgument,
    ValueKind,
} from "..";
import { BrsComponent } from "../components/BrsComponent";
import { BrsDevice } from "../../device/BrsDevice";
import { RuntimeError, RuntimeErrorDetail } from "../../error/BrsError";
import { Interpreter } from "../../interpreter";
import { sprintf } from "@lvcabral/sprintf";

/**
 * BrightScript Interface ifToStr
 * https://developer.roku.com/docs/references/brightscript/interfaces/iftostr.md
 */
export class IfToStr {
    private static readonly shared = new Map<string, Callable>();

    /**
     * The `toStr` method for components that use the given default format. Defined once per format
     * and shared by every component that registers it: the implementation receives the component as
     * `this` (see `Callable.isMethodStyle`).
     * @param format the printf-like format used when `toStr()` gets no argument, or a pattern to strip
     *   from the component's string form.
     * @returns the shared method-style Callable.
     */
    static toStr(format: string | RegExp = ""): Callable {
        const key = typeof format === "string" ? `s${format}` : `r${format}`;
        let method = IfToStr.shared.get(key);
        if (!method) {
            method = IfToStr.create(format);
            IfToStr.shared.set(key, method);
        }
        return method;
    }

    /** Returns the object's value formatted as a string according to the specified printf-like format string. */
    private static create(format: string | RegExp): Callable {
        const defaultFormat = typeof format === "string" ? format : undefined;
        const defaultRegEx = format instanceof RegExp ? format : undefined;
        return new Callable("toStr", {
            signature: {
                args: [new StdlibArgument("format", ValueKind.String, BrsInvalid.Instance)],
                returns: ValueKind.String,
            },
            impl: function (this: BrsComponent, interpreter: Interpreter, format: BrsString | BrsInvalid) {
                if (format instanceof BrsInvalid) {
                    if (defaultFormat?.length) {
                        format = new BrsString(defaultFormat);
                    } else if (defaultRegEx) {
                        return new BrsString(this.toString().replace(defaultRegEx, ""));
                    } else if (isBoxedNumber(this)) {
                        return new BrsString(this.toString());
                    } else if (isComparable(this) || this instanceof RoBoolean || this instanceof RoInvalid) {
                        return new BrsString(this.getValue().toString());
                    } else {
                        throw new RuntimeError(
                            RuntimeErrorDetail.MemberFunctionNotFound,
                            interpreter.location,
                            interpreter.getBacktrace()
                        );
                    }
                }
                if (!(isBoxedNumber(this) || this instanceof RoString)) {
                    throw new RuntimeError(
                        RuntimeErrorDetail.MemberFunctionNotFound,
                        interpreter.location,
                        interpreter.getBacktrace()
                    );
                }
                const value = this.getValue();
                const tokens = format.value.split("%").length - 1;
                if (tokens === 0) {
                    return new BrsString(format.value);
                }
                // Starting with the format keeps the array untyped: V8 clears the sign of a NaN stored in a numeric array.
                const args: [string, ...any[]] = [format.value];
                for (let i = 0; i < tokens; i++) {
                    args.push(value);
                }
                try {
                    checkFormatSpecifiers(format.value);
                    return new BrsString(sprintf(...args));
                } catch (err: any) {
                    if (BrsDevice.isDevMode) {
                        BrsDevice.stderr.write(
                            `warning,ifToStr.toStr() Error: ${err.message} - ${
                                format.value
                            } at ${interpreter.formatLocation()}`
                        );
                    }
                    const errorDetail = err.message?.includes("expecting number")
                        ? RuntimeErrorDetail.TypeMismatch
                        : RuntimeErrorDetail.InvalidFormatSpecifier;
                    throw new RuntimeError(errorDetail, interpreter.location, interpreter.getBacktrace());
                }
            },
        });
    }
}

const unsupportedConversions = new Set(["a", "A", "i", "u"]);

/**
 * Rejects the conversions and flag the sprintf library accepts but a device does not: `%a`, `%A`, `%i`, `%u` and `#`.
 * @param format the format string.
 * @throws an `Error` with an "unsupported placeholder" message.
 */
export function checkFormatSpecifiers(format: string) {
    for (const [spec, flags, conversion] of format.matchAll(/%([-+ 0#]*)\d*(?:\.\d*)?(.?)/g)) {
        if (conversion !== "%" && (flags.includes("#") || unsupportedConversions.has(conversion))) {
            throw new Error(`[sprintf] unsupported placeholder ${spec}`);
        }
    }
}
