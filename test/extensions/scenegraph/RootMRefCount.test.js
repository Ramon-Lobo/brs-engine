const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const brs = require("../../../packages/node/bin/brs.node.js");

const { SGNodeFactory } = scenegraph;
const { Interpreter, Callable, ValueKind } = brs;
const { BrsInvalid, BrsString, RoAssociativeArray, RoURLTransfer } = brs.types;

// The root `m` of a component must survive the nested calls made while it is the current `m`.
// Function scopes take a reference on `m` when they start and drop it when they exit; if the
// count of the root `m` drifted to zero at a nested exit, its children (an roUrlTransfer and the
// port callback it registered) were disposed under the running component, and a later async
// transfer was never polled.
describe("component root m reference count", () => {
    const loc = { file: "test", start: { line: 1, column: 1 }, end: { line: 1, column: 1 } };
    let interpreter;
    let node;
    let nodeM;
    let disposed;

    beforeEach(() => {
        interpreter = new Interpreter();
        nodeM = new RoAssociativeArray([]);
        const transfer = new RoURLTransfer();
        disposed = 0;
        const original = transfer.dispose.bind(transfer);
        transfer.dispose = () => {
            disposed++;
            original();
        };
        nodeM.set(new BrsString("client"), transfer);
        // the component's node owns its root m, as the node factory sets it up
        node = SGNodeFactory.createNode("Node");
        node.adoptM(nodeM);
    });

    /** A function that calls `depth` more nested functions, each run with the root `m`. */
    function nested(depth) {
        return new Callable("nested" + depth, {
            signature: { args: [], returns: ValueKind.Void },
            impl: (interp) => {
                if (depth > 0) {
                    interp.call(nested(depth - 1), [], interp.environment.getRootM(), loc);
                }
                return BrsInvalid.Instance;
            },
        });
    }

    /** Enters the component the way init, observers and port callbacks do. */
    function enterComponent(body) {
        interpreter.inSubEnv((sub) => {
            sub.environment.setM(nodeM);
            sub.environment.setRootM(nodeM);
            body(sub);
            return BrsInvalid.Instance;
        });
    }

    it("keeps the root m and its roUrlTransfer alive across nested calls", () => {
        enterComponent((sub) => {
            for (let i = 0; i < 4; i++) {
                sub.call(nested(3), [], nodeM, loc);
            }
        });
        for (let i = 0; i < 4; i++) {
            enterComponent((sub) => sub.call(nested(3), [], nodeM, loc));
        }
        expect(disposed).toBe(0);
        expect(nodeM.getReferenceCount()).toBeGreaterThan(0);
    });

    it("keeps the root m alive when an explicit environment is entered once per class of the component", () => {
        // the node factory runs each class of a component's hierarchy in the same environment
        const env = interpreter.environment.createSubEnvironment();
        for (let i = 0; i < 3; i++) {
            interpreter.inSubEnv((sub) => {
                sub.environment.setM(nodeM);
                sub.environment.setRootM(nodeM);
                sub.call(nested(2), [], nodeM, loc);
                return BrsInvalid.Instance;
            }, env);
        }
        expect(disposed).toBe(0);
        expect(nodeM.getReferenceCount()).toBeGreaterThan(0);
    });

    it("releases the root m when the owning node is disposed", () => {
        enterComponent((sub) => sub.call(nested(2), [], nodeM, loc));
        expect(disposed).toBe(0);
        node.dispose();
        expect(nodeM.getReferenceCount()).toBe(0);
        expect(disposed).toBe(1);
    });

    it("keeps a single owner reference when the same m is adopted again", () => {
        const before = nodeM.getReferenceCount();
        node.adoptM(nodeM);
        expect(nodeM.getReferenceCount()).toBe(before);
    });

    describe("a Task's callFunc snapshot", () => {
        let task;
        let helper;
        let helperM;
        let helperDisposed;

        beforeEach(() => {
            helperM = new RoAssociativeArray([]);
            const transfer = new RoURLTransfer();
            helperDisposed = 0;
            const original = transfer.dispose.bind(transfer);
            transfer.dispose = () => {
                helperDisposed++;
                original();
            };
            helperM.set(new BrsString("client"), transfer);
            helper = SGNodeFactory.createNode("Node");
            helper.adoptM(helperM);

            task = SGNodeFactory.createNode("Task");
            const taskM = new RoAssociativeArray([]);
            taskM.set(new BrsString("helper"), helper);
            task.adoptM(taskM);
            task.funcNames.add("dowork");
            task.captureCallFuncSnapshot();
        });

        /** Runs a render-initiated callFunc dispatch: the snapshot is the m of the callee. */
        function dispatch() {
            const snapshot = task.callFuncM;
            interpreter.inSubEnv((sub) => {
                sub.environment.setM(snapshot);
                sub.environment.setRootM(snapshot);
                return BrsInvalid.Instance;
            });
        }

        it("does not dispose what the snapshot holds when callFunc is dispatched repeatedly", () => {
            const before = helper.getReferenceCount();
            for (let i = 0; i < 4; i++) {
                dispatch();
            }
            expect(helper.getReferenceCount()).toBe(before);
            expect(helperM.getReferenceCount()).toBeGreaterThan(0);
            expect(helperDisposed).toBe(0);
        });

        it("releases the snapshot when the Task is disposed", () => {
            const snapshot = task.callFuncM;
            dispatch();
            task.dispose();
            expect(snapshot.getReferenceCount()).toBe(0);
        });
    });
});
