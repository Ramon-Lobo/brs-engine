const brs = require("../../../packages/node/bin/brs.node");
const { Interpreter } = brs;
const {
    Int32,
    Float,
    Double,
    Int64,
    BrsBoolean,
    BrsInvalid,
    RoInt,
    RoFloat,
    RoDouble,
    RoLongInteger,
    RoBoolean,
    RoInvalid,
} = brs.types;

/**
 * A boxed value is allocated every time a field or `.toStr()` receiver is boxed, so the method and interface
 * tables are built on the first method or interface lookup, not in the constructor.
 */
describe("boxed values build their methods lazily", () => {
    const cases = [
        ["roInt", () => new RoInt(new Int32(7)), "ifInt", "getInt", "ifIntOps", "7"],
        ["roFloat", () => new RoFloat(new Float(1.5)), "ifFloat", "getFloat", "ifToStr", "1.5"],
        ["roDouble", () => new RoDouble(new Double(2.5)), "ifDouble", "getDouble", "ifToStr", "2.5"],
        ["roLongInteger", () => new RoLongInteger(new Int64(9)), "ifLongInt", "getLongInt", "ifToStr", "9"],
        ["roBoolean", () => new RoBoolean(BrsBoolean.True), "ifBoolean", "getBoolean", "ifToStr", "true"],
        ["roInvalid", () => new RoInvalid(), undefined, undefined, "ifToStr", "invalid"],
    ];

    test.each(cases)(
        "%s: no tables until the first lookup, then the same surface as before",
        (_n, make, iface, getter, strIface) => {
            const value = make();
            expect(value.methodMap).toBeUndefined();
            expect(value.interfaceMap).toBeUndefined();

            expect(value.hasInterface(strIface)).toBe(true);
            expect(value.getMethod("toStr")).toBeDefined();
            if (iface) {
                expect(value.hasInterface(iface)).toBe(true);
                expect(value.getMethod(getter)).toBeDefined();
            }
            expect(value.hasInterface("ifNotThere")).toBe(false);
        }
    );

    test.each(cases)("%s: toStr works on a value whose tables were never built", (_n, make, _i, _g, _s, text) => {
        const value = make();
        const result = value.getMethod("toStr").call(new Interpreter());
        expect(result.value).toBe(text);
    });

    test("setInt / getInt keep the value of the instance that owns them", () => {
        const a = new RoInt(new Int32(1));
        const b = new RoInt(new Int32(2));
        const interpreter = new Interpreter();
        a.getMethod("setInt").call(interpreter, new Int32(10));
        expect(a.getMethod("getInt").call(interpreter).getValue()).toBe(10);
        expect(b.getMethod("getInt").call(interpreter).getValue()).toBe(2);
        expect(b.getValue()).toBe(2);
    });

    test("a copy builds its own methods", () => {
        const a = new RoInt(new Int32(1));
        a.getMethod("getInt");
        const copy = a.copy();
        expect(copy.methodMap).toBeUndefined();
        expect(copy.getMethod("getInt")).toBeDefined();
    });
});
