const v8 = require("v8");
const vm = require("vm");
const brs = require("../../../packages/node/bin/brs.node");
const { methodSurface, coreComponents } = require("../../testUtils/methodSurface");
const recorded = require("../resources/method-surface.json");

const { Interpreter } = brs;
const {
    BrsComponent,
    BrsString,
    BrsBoolean,
    BrsInvalid,
    Callable,
    Float,
    Int32,
    RoArray,
    RoAssociativeArray,
    RoBoolean,
    RoFloat,
    RoInt,
    RoInvalid,
    RoString,
    StdlibArgument,
    ValueKind,
} = brs.types;
const { GetInterface, FindMemberFunction } = brs.stdlib;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");

const aa = (...keys) => new RoAssociativeArray(keys.map((key) => ({ name: new BrsString(key), value: new Int32(1) })));

describe("method surface of components that share their methods per class", () => {
    // The recording predates the change: same interfaces in the same order, same methods, same signatures.
    for (const [name, make] of Object.entries(coreComponents(brs.types))) {
        it(`${name} matches the surface recorded before methods were shared`, () => {
            expect(methodSurface(make())).toEqual(recorded[name]);
            // a later instance (which reuses the class table) and a third one after that
            expect(methodSurface(make())).toEqual(recorded[name]);
            expect(methodSurface(make())).toEqual(recorded[name]);
        });
    }
});

describe("methods shared per class", () => {
    const interpreter = new Interpreter();

    it("binds each lookup to the instance it was made on", () => {
        const one = aa("a");
        const three = aa("a", "b", "c");
        const countOne = one.getMethod("count");
        const countThree = three.getMethod("count");
        expect(countOne).not.toBe(countThree);
        expect(countThree.call(interpreter).getValue()).toBe(3);
        expect(countOne.call(interpreter).getValue()).toBe(1);
        // a method obtained earlier keeps its instance after other instances were used
        expect(countThree.call(interpreter).getValue()).toBe(3);
    });

    it("returns the same Callable for repeated lookups on one instance, whatever the case", () => {
        const array = new RoArray([]);
        expect(array.getMethod("push")).toBe(array.getMethod("PUSH"));
        expect(array.getMethod("push")).toBe(array.getMethod("push"));
        expect(array.getMethod("push").equalTo(array.getMethod("push"))).toBe(BrsBoolean.True);
        expect(array.getMethod("push").equalTo(new RoArray([]).getMethod("push"))).toBe(BrsBoolean.False);
    });

    it("keeps the name and signatures of the method on the bound Callable", () => {
        const push = new RoArray([]).getMethod("push");
        expect(push.getName()).toBe("push");
        expect(push.toString()).toBe("<Function: push>");
        expect(push.signatures).toHaveLength(1);
        expect(push.signatures[0].signature.args.map((arg) => arg.name.text)).toEqual(["talue"]);
        expect(push.isMethodStyle()).toBe(false);
    });

    it("shares one table between instances and none of the per-instance Callables", () => {
        const first = new RoFloat(new Float(1));
        const second = new RoFloat(new Float(2));
        expect(first.interfaces).toBe(second.interfaces);
        expect(first.hasInterface("ifFloat")).toBe(true);
        expect(second.getMethod("getFloat").call(interpreter).getValue()).toBe(2);
        expect(first.getMethod("getFloat").call(interpreter).getValue()).toBe(1);
        first.getMethod("setFloat").call(interpreter, new Float(5));
        expect(first.getValue()).toBe(5);
        expect(second.getValue()).toBe(2);
    });

    it("honours the interface filter", () => {
        const array = new RoArray([new Int32(1)]);
        array.setFilter("ifEnum");
        expect(array.getMethod("push")).toBeUndefined();
        // the filter applies to one lookup only
        expect(array.getMethod("push")).toBeDefined();
        array.setFilter("ifEnum");
        expect(array.getMethod("isEmpty").call(interpreter)).toBe(BrsBoolean.False);
        array.setFilter("ifNope");
        expect(array.getMethod("isEmpty")).toBeUndefined();
    });

    it("answers GetInterface and FindMemberFunction as before", () => {
        const array = new RoArray([]);
        expect(GetInterface.call(interpreter, array, new BrsString("ifArray")).toString()).toBe("<Interface: ifArray>");
        expect(GetInterface.call(interpreter, array, new BrsString("ifNope"))).toBe(BrsInvalid.Instance);
        expect(FindMemberFunction.call(interpreter, array, new BrsString("PUSH")).toString()).toBe(
            "<Interface: ifArray>"
        );
        expect(FindMemberFunction.call(interpreter, array, new BrsString("sortBy")).toString()).toBe(
            "<Interface: ifArraySort>"
        );
    });

    it("uses the format of the class for toStr", () => {
        expect(new RoFloat(new Float(1.5)).getMethod("toStr").call(interpreter).value).toBe("1.5");
        expect(new RoInt(new Int32(7)).getMethod("toStr").call(interpreter, new BrsString("%03d")).value).toBe("007");
        expect(new RoBoolean(BrsBoolean.True).getMethod("toStr").call(interpreter).value).toBe("true");
        expect(new RoInvalid().getMethod("toStr").call(interpreter).value).toBe("invalid");
        expect(new RoString(new BrsString("x")).getMethod("toStr").call(interpreter).value).toBe("x");
    });
});

describe("a change to one instance's methods", () => {
    const interpreter = new Interpreter();
    const hello = (text) =>
        new Callable("hello", {
            signature: { args: [], returns: ValueKind.String },
            impl: () => new BrsString(text),
        });

    it("appends to that instance only, after the class interfaces", () => {
        const changed = aa("a");
        const other = aa("a");
        changed.getMethod("count"); // the class table is in use before the change
        changed.registerMethods({ ifHello: [hello("hi")] });
        expect(changed.getMethod("hello").call(interpreter).value).toBe("hi");
        expect([...changed.interfaces.keys()]).toEqual(["ifassociativearray", "ifenum", "ifhello"]);
        expect(other.getMethod("hello")).toBeUndefined();
        expect([...other.interfaces.keys()]).toEqual(["ifassociativearray", "ifenum"]);
        expect(aa().getMethod("hello")).toBeUndefined();
        expect(changed.getMethod("count").call(interpreter).getValue()).toBe(1);
    });

    it("overrides on that instance only, also after the method was already looked up", () => {
        const changed = aa("a", "b");
        const other = aa("a", "b");
        expect(changed.getMethod("count").call(interpreter).getValue()).toBe(2);
        changed.overrideMethods([
            new Callable("count", { signature: { args: [], returns: ValueKind.Int32 }, impl: () => new Int32(99) }),
        ]);
        expect(changed.getMethod("count").call(interpreter).getValue()).toBe(99);
        expect(other.getMethod("count").call(interpreter).getValue()).toBe(2);
        expect(aa().getMethod("count").call(interpreter).getValue()).toBe(0);
    });

    it("binds a method-style Callable registered on a single instance to that instance", () => {
        const component = new BrsComponent("roEmpty");
        component.tag = "mine";
        component.appendMethods([
            new Callable("tag", {
                signature: { args: [], returns: ValueKind.String },
                impl: function () {
                    return new BrsString(this.tag);
                },
            }),
        ]);
        expect(component.getMethod("tag").call(interpreter).value).toBe("mine");
        expect(component.getMethod("tag")).toBe(component.getMethod("tag"));
    });
});

describe("classes that cannot share", () => {
    const interpreter = new Interpreter();

    it("keeps per-instance methods for a subclass that adds a method closing over the instance", () => {
        class Tagged extends RoAssociativeArray {
            constructor(tag) {
                super([]);
                this.tag = tag;
            }
            buildMethods() {
                super.buildMethods();
                this.registerMethods({
                    ifTag: [
                        new Callable("tag", {
                            signature: { args: [], returns: ValueKind.String },
                            impl: () => new BrsString(this.tag),
                        }),
                    ],
                });
            }
        }
        const first = new Tagged("first");
        const second = new Tagged("second");
        expect(first.getMethod("tag").call(interpreter).value).toBe("first");
        expect(second.getMethod("tag").call(interpreter).value).toBe("second");
        expect(first.interfaces).not.toBe(second.interfaces);
        expect(first.getMethod("count").call(interpreter).getValue()).toBe(0);
        // the base class is unaffected
        expect(aa().getMethod("tag")).toBeUndefined();
        expect(aa().interfaces).toBe(aa().interfaces);
    });

    it("shares the table of a subclass whose own methods are method-style, separately from its base", () => {
        class Sized extends RoAssociativeArray {
            buildMethods() {
                super.buildMethods();
                this.registerMethods({
                    ifSized: [
                        new Callable("double", {
                            signature: { args: [new StdlibArgument("by", ValueKind.Int32)], returns: ValueKind.Int32 },
                            impl: function (_interpreter, by) {
                                return new Int32(this.elements.size * by.getValue());
                            },
                        }),
                    ],
                });
            }
        }
        const first = new Sized([{ name: new BrsString("a"), value: new Int32(1) }]);
        const second = new Sized([]);
        expect(first.interfaces).toBe(second.interfaces);
        expect(first.interfaces).not.toBe(aa().interfaces);
        expect(first.getMethod("double").call(interpreter, new Int32(4)).getValue()).toBe(4);
        expect(second.getMethod("double").call(interpreter, new Int32(4)).getValue()).toBe(0);
        expect(aa().getMethod("double")).toBeUndefined();
    });
});

describe("memory per instance", () => {
    /** Bytes of live heap one instance costs, measured over `count` retained instances. */
    function bytesEach(make, count = 4000) {
        for (let i = 0; i < 200; i++) {
            make();
        }
        const keep = new Array(count);
        gc();
        gc();
        const before = process.memoryUsage().heapUsed;
        for (let i = 0; i < count; i++) {
            keep[i] = make();
        }
        gc();
        gc();
        const after = process.memoryUsage().heapUsed;
        expect(keep).toHaveLength(count);
        return (after - before) / count;
    }

    // Before: 12 Callables per roAssociativeArray (about 5.4 KB), 9 per roArray, and about 2.7 KB
    // for a boxed number or boolean, whether or not a method was ever called.
    it("an empty roAssociativeArray stays under 1 KB", () => {
        expect(bytesEach(() => new RoAssociativeArray([]))).toBeLessThan(1000);
    });

    it("an roAssociativeArray that had a method called stays under 1.5 KB", () => {
        expect(
            bytesEach(() => {
                const value = new RoAssociativeArray([]);
                value.getMethod("count");
                return value;
            })
        ).toBeLessThan(1500);
    });

    it("an roArray that had a method called stays under 1 KB", () => {
        expect(
            bytesEach(() => {
                const value = new RoArray([]);
                value.getMethod("push");
                return value;
            })
        ).toBeLessThan(1000);
    });

    it("boxed values stay under 300 bytes", () => {
        expect(bytesEach(() => new RoFloat(new Float(1.5)))).toBeLessThan(300);
        expect(bytesEach(() => new RoBoolean(BrsBoolean.True))).toBeLessThan(300);
        expect(bytesEach(() => new RoInt(new Int32(1)))).toBeLessThan(300);
        expect(bytesEach(() => new RoInvalid())).toBeLessThan(300);
    });

    it("a boxed value that had a method called stays under 700 bytes", () => {
        expect(
            bytesEach(() => {
                const value = new RoString(new BrsString("a"));
                value.getMethod("len");
                return value;
            })
        ).toBeLessThan(700);
    });
});

describe("roAssociativeArray key index", () => {
    const interpreter = new Interpreter();
    const str = (value) => new BrsString(value);
    const keysOf = (value) =>
        value
            .getMethod("keys")
            .call(interpreter)
            .getElements()
            .map((key) => key.toString());

    it("keeps one plain entry per key while keys do not differ by case only", () => {
        const value = aa("Alpha", "beta");
        expect([...value.keyMap.entries()]).toEqual([
            ["alpha", "Alpha"],
            ["beta", "beta"],
        ]);
        // a write with another casing re-cases the key (as before)
        value.set(str("ALPHA"), new Int32(2));
        expect(value.keyMap.get("alpha")).toBe("alpha");
        expect(value.get(str("Alpha")).getValue()).toBe(2);
        expect(keysOf(value)).toEqual(["alpha", "beta"]);
    });

    it("holds keys that differ only by case side by side in case-sensitive mode", () => {
        const value = new RoAssociativeArray([]);
        value.getMethod("setModeCaseSensitive").call(interpreter);
        const add = value.getMethod("addReplace");
        add.call(interpreter, str("Key"), new Int32(1));
        add.call(interpreter, str("KEY"), new Int32(2));
        add.call(interpreter, str("other"), new Int32(3));
        expect(keysOf(value)).toEqual(["KEY", "Key", "other"]);
        expect(value.getMethod("lookup").call(interpreter, str("KEY")).getValue()).toBe(2);
        expect(value.getMethod("lookup").call(interpreter, str("Key")).getValue()).toBe(1);
        // the case-insensitive lookup answers with the first key stored under that name
        expect(value.getMethod("lookupCI").call(interpreter, str("key")).getValue()).toBe(1);
        expect(value.getMethod("doesExist").call(interpreter, str("kEY"))).toBe(BrsBoolean.False);

        const remove = value.getMethod("delete");
        expect(remove.call(interpreter, str("Key"))).toBe(BrsBoolean.True);
        expect(value.getMethod("lookupCI").call(interpreter, str("key")).getValue()).toBe(2);
        expect(remove.call(interpreter, str("KEY"))).toBe(BrsBoolean.True);
        expect(value.keyMap.has("key")).toBe(false);
        expect(remove.call(interpreter, str("OTHER"))).toBe(BrsBoolean.False);
        expect(remove.call(interpreter, str("other"))).toBe(BrsBoolean.True);
        expect(value.keyMap.size).toBe(0);
        expect(keysOf(value)).toEqual([]);
    });

    it("costs less than 250 bytes per key", () => {
        const names = Array.from({ length: 16 }, (_, i) => `key${i}`);
        const one = new Int32(1);
        const make = () => new RoAssociativeArray(names.map((name) => ({ name: new BrsString(name), value: one })));
        for (let i = 0; i < 100; i++) {
            make();
        }
        const count = 1000;
        const keep = new Array(count);
        gc();
        gc();
        const before = process.memoryUsage().heapUsed;
        for (let i = 0; i < count; i++) {
            keep[i] = make();
        }
        gc();
        gc();
        expect(keep).toHaveLength(count);
        // before: a Set (and its table) per key, about 400 bytes per key
        expect((process.memoryUsage().heapUsed - before) / count / names.length).toBeLessThan(250);
    });
});
