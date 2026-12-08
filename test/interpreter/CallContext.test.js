const vm = require("vm");
const v8 = require("v8");
const brs = require("../../packages/node/bin/brs.node");
const { Interpreter, Lexer, Parser } = brs;
const { createMockStreams, allArgs } = require("../e2e/E2ETests");

/** Runs `source` and returns the lines it printed. */
function run(source) {
    const streams = createMockStreams();
    const interpreter = new Interpreter(streams);
    const { tokens } = Lexer.scan(source);
    const { statements, errors } = Parser.parse(tokens);
    expect(errors).toEqual([]);
    interpreter.exec(statements);
    const lines = allArgs(streams.stdout.write)
        .join("")
        .split(/\r?\n/)
        .filter((l) => l !== "");
    return { interpreter, lines };
}

describe("`m` binding of calls through a member or index read", () => {
    it("binds m to the AA for dotted and indexed calls", () => {
        const { lines } = run(`
            function who()
                return m.name
            end function
            a = { name: "a", who: who }
            print a.who()
            print a["who"]()
            k = "who"
            print a[k]()
        `);
        expect(lines).toEqual(["a", "a", "a"]);
    });

    it("binds each call in a.fn(b.fn()) to its own receiver", () => {
        const { lines } = run(`
            function who(arg = "")
                return m.name + arg
            end function
            a = { name: "a", who: who }
            b = { name: "b", who: who }
            print a.who(b.who())
            print a["who"](b["who"]())
            print a.who(b["who"](a.who()))
        `);
        expect(lines).toEqual(["ab", "ab", "aba"]);
    });

    it("keeps the receiver for chained member calls", () => {
        const { lines } = run(`
            function who()
                return m.name
            end function
            inner = { name: "inner", who: who }
            outer = { name: "outer", inner: inner, who: who }
            print outer.inner.who()
            print outer.who()
        `);
        expect(lines).toEqual(["inner", "outer"]);
    });

    it("does not carry a receiver over to a function read earlier", () => {
        const { lines } = run(`
            function who()
                if m.name = invalid then return "root"
                return m.name
            end function
            a = { name: "a", who: who }
            f = a.who
            print f()
            print a.who()
            print f()
        `);
        expect(lines).toEqual(["root", "a", "root"]);
    });

    it("calls a function held in an array with the caller's m", () => {
        const { lines } = run(`
            function who()
                if m.name = invalid then return "root"
                return m.name
            end function
            a = { name: "a", who: who }
            x = a.who()
            arr = [who]
            print arr[0]()
        `);
        expect(lines).toEqual(["root"]);
    });

    it("does not leak the receiver into a call whose callee is not a member read", () => {
        const { lines } = run(`
            function who()
                if m.name = invalid then return "root"
                return m.name
            end function
            function pick(f)
                return f
            end function
            a = { name: "a", who: who }
            print pick(a.who)()
            print a.who()
        `);
        expect(lines).toEqual(["root", "a"]);
    });
});

describe("function values do not retain the object they were read from", () => {
    const gc = (() => {
        v8.setFlagsFromString("--expose-gc");
        return vm.runInNewContext("gc");
    })();

    it("lets an AA be collected after calling its method", async () => {
        const { interpreter } = run(`
            function touch()
                m.hit = true
            end function
            holder = { touch: touch }
            obj = { touch: touch }
            obj.touch()
            obj["touch"]()
        `);
        const env = interpreter.environment;
        const ref = new WeakRef(env.get({ text: "obj", location: undefined }));
        env.remove("obj");
        // WeakRef targets stay alive until the current job ends: wait for a turn
        await new Promise((resolve) => setTimeout(resolve, 0));
        gc();
        await new Promise((resolve) => setTimeout(resolve, 0));
        gc();
        expect(ref.deref()).toBeUndefined();
    });
});
