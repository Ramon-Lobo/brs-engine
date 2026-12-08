/**
 * Describes the method surface of a component the way BrightScript can see it: its interfaces in
 * registration order (`GetInterface`, `FindMemberFunction`), the methods of each interface, and the
 * signatures of every method (argument names, types, defaults, return type).
 *
 * `test/brsTypes/resources/method-surface.json` and `test/extensions/scenegraph/resources/node-method-surface.json`
 * were produced with this function from the build BEFORE methods became shared per class, so the
 * tests that compare against them prove the surface did not change. To record a component that is
 * converted later, run `node test/testUtils/methodSurface.js` against a build that predates its conversion.
 */
function methodSurface(component) {
    const interfaces = [];
    for (const [key, iface] of component.interfaces) {
        interfaces.push({ key, name: iface.name, methods: [...iface.methodNames] });
    }
    const methods = {};
    for (const iface of interfaces) {
        for (const name of iface.methods) {
            const callable = component.getMethod(name);
            methods[name] = callable
                ? {
                      name: callable.getName(),
                      signatures: callable.signatures.map(({ signature }) => ({
                          args: signature.args.map((arg) => {
                              const value = arg.defaultValue?.value;
                              return [arg.name.text, arg.type.kind, value === undefined ? null : String(value)];
                          }),
                          returns: signature.returns,
                          variadic: signature.variadic === true,
                      })),
                  }
                : null;
        }
    }
    return { component: component.getComponentName(), interfaces, methods };
}

/** One instance of every core component whose methods are shared per class. */
function coreComponents(types) {
    const { BrsString, BrsBoolean, Int32, Int64, Float, Double, Callable } = types;
    return {
        roAssociativeArray: () => new types.RoAssociativeArray([]),
        roArray: () => new types.RoArray([]),
        roList: () => new types.RoList([]),
        roXMLList: () => new types.RoXMLList(),
        roByteArray: () => new types.RoByteArray(),
        roString: () => new types.RoString(new BrsString("a")),
        roBoolean: () => new types.RoBoolean(BrsBoolean.True),
        roInt: () => new types.RoInt(new Int32(1)),
        roLongInteger: () => new types.RoLongInteger(new Int64(1)),
        roFloat: () => new types.RoFloat(new Float(1.5)),
        roDouble: () => new types.RoDouble(new Double(1.5)),
        roInvalid: () => new types.RoInvalid(),
        roFunction: () => new types.RoFunction(new Callable("f")),
    };
}

module.exports = { methodSurface, coreComponents };

if (require.main === module) {
    // node test/testUtils/methodSurface.js <path to brs.node.js> > test/brsTypes/resources/method-surface.json
    const brs = require(require("node:path").resolve(process.argv[2]));
    const out = {};
    for (const [name, make] of Object.entries(coreComponents(brs.types))) {
        out[name] = methodSurface(make());
    }
    process.stdout.write(JSON.stringify(out, null, 1) + "\n");
}
