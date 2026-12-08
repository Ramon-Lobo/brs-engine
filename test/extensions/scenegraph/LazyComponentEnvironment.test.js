const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { getComponentDefinitionMap, setupInterpreterWithSubEnvs, sgRoot, brsValueOf } = scenegraph;
const { Interpreter, Callable } = core;

/**
 * A component's scope (lex/parse of its script closure and one Callable per function) is built the first time
 * its environment is read, once per thread, instead of for every component of the package at load.
 */
describe("lazy component environments", () => {
    const files = {
        "pkg:/components/Base.xml": `<component name="Base" extends="Group">
    <script type="text/brightscript" uri="pkg:/components/base.brs" />
</component>`,
        "pkg:/components/Child.xml": `<component name="Child" extends="Base">
    <script type="text/brightscript" uri="pkg:/components/child.brs" />
    <script type="text/brightscript"><![CDATA[function inlineFn() as String
    return "inline"
end function]]></script>
</component>`,
        "pkg:/components/Unused.xml": `<component name="Unused" extends="Group">
    <script type="text/brightscript" uri="pkg:/components/unused.brs" />
</component>`,
        "pkg:/components/Broken.xml": `<component name="Broken" extends="Group">
    <script type="text/brightscript" uri="pkg:/components/broken.brs" />
</component>`,
        "pkg:/components/base.brs": `function baseFn() as String
    return "base"
end function
function shadowed() as String
    return "base"
end function`,
        "pkg:/components/child.brs": `function childFn() as String
    return "child"
end function
function shadowed() as String
    return "child"
end function`,
        "pkg:/components/unused.brs": `function unusedFn() as String
    return "unused"
end function`,
        "pkg:/components/broken.brs": `function broken(
    this is not brightscript`,
    };

    let reads;
    let posted;
    let originalPostMessage;
    let components;
    let interpreter;

    function createMockFS() {
        return {
            existsSync: vi.fn(() => true),
            findSync: vi.fn((_dir, ext) => (ext === "xml" ? Object.keys(files).filter((f) => f.endsWith(".xml")) : [])),
            readFileSync: vi.fn((path) => {
                reads.push(path);
                if (!(path in files)) {
                    throw new Error(`no such file ${path}`);
                }
                return files[path];
            }),
            readProtectedSource: vi.fn(() => undefined),
        };
    }

    const scriptReads = () => reads.filter((r) => r.endsWith(".brs"));

    function call(def, name) {
        let result;
        interpreter.inSubEnv((sub) => {
            const fn = sub.getCallableFunction(name);
            result = fn instanceof Callable ? fn.call(sub) : fn;
            return fn;
        }, def.environment);
        return result?.getValue?.();
    }

    beforeEach(() => {
        reads = [];
        posted = [];
        originalPostMessage = global.postMessage;
        global.postMessage = vi.fn((msg) => posted.push(String(msg)));
        components = getComponentDefinitionMap(createMockFS());
        interpreter = new Interpreter();
        setupInterpreterWithSubEnvs(interpreter, components, new Map());
    });

    afterEach(() => {
        global.postMessage = originalPostMessage;
        sgRoot.setNodeDefMap(new Map());
    });

    test("setup reads no script and reports nothing until a component is used", () => {
        expect(scriptReads()).toEqual([]);
        expect(posted.filter((m) => m.startsWith("error"))).toEqual([]);
        expect(components.get("child").setupPending).toBe(true);
    });

    test("first read builds the whole extends chain once and caches it", () => {
        const child = components.get("child");
        expect(call(child, "childFn")).toBe("child");
        expect(call(child, "baseFn")).toBe("base");
        expect(call(child, "inlineFn")).toBe("inline");
        // the child's own function wins over the inherited one of the same name
        expect(call(child, "shadowed")).toBe("child");
        expect(child.setupPending).toBe(false);
        expect(scriptReads().sort()).toEqual(["pkg:/components/base.brs", "pkg:/components/child.brs"]);

        const before = scriptReads().length;
        const env = child.environment;
        expect(child.environment).toBe(env);
        expect(scriptReads().length).toBe(before);
        // the base component is built on its own first read, sharing the already parsed script
        expect(call(components.get("base"), "baseFn")).toBe("base");
        expect(scriptReads().length).toBe(before);
        expect(components.get("unused").setupPending).toBe(true);
        expect(scriptReads()).not.toContain("pkg:/components/unused.brs");
    });

    test("a script that fails to parse is reported with the component name when first used, once", () => {
        const broken = components.get("broken");
        expect(posted.filter((m) => m.includes("Broken"))).toEqual([]);
        expect(broken.environment).toBeDefined();
        const errors = posted.filter((m) => m.startsWith('error,[sg] Failed to set up component "Broken"'));
        expect(errors).toHaveLength(1);
        // not retried on every read; other components are unaffected
        expect(broken.environment).toBeDefined();
        expect(posted.filter((m) => m.includes('component "Broken"'))).toHaveLength(1);
        expect(call(components.get("base"), "baseFn")).toBe("base");
    });

    test("the interpreter entry point option is untouched by a lazy build", () => {
        interpreter.options.entryPoint = true;
        components.get("child").environment;
        expect(interpreter.options.entryPoint).toBe(true);
    });

    test("scopeStatements builds on read; peekScopeStatements does not", () => {
        const base = components.get("base");
        expect(base.peekScopeStatements()).toBeUndefined();
        expect(base.setupPending).toBe(true);
        expect(base.scopeStatements.length).toBeGreaterThan(0);
        expect(base.peekScopeStatements()).toBe(base.scopeStatements);
    });

    test("a function value from another thread builds only the component that owns its script", () => {
        sgRoot.setNodeDefMap(components);
        const restored = brsValueOf({
            _callable_: "unusedFn",
            _location_: { file: "pkg:/components/unused.brs", line: 1, column: 0 },
        });
        expect(restored.call(interpreter).getValue()).toBe("unused");
        expect(components.get("unused").setupPending).toBe(false);
        expect(components.get("child").setupPending).toBe(true);
        expect(scriptReads()).toEqual(["pkg:/components/unused.brs"]);
    });
});
