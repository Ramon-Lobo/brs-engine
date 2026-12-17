const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { SGNodeFactory, sgRoot, sgClock } = scenegraph;
const { BrsBoolean, BrsString, Float, RoArray } = core;

let fakeNow;

beforeEach(() => {
    fakeNow = 10_000;
    sgClock.setSource({ now: () => fakeNow, perfNow: () => fakeNow });
});

afterEach(() => {
    for (const timer of sgRoot.timers) {
        timer.setValue("control", new BrsString("stop"));
    }
    for (const animation of sgRoot.animations) {
        animation.stop();
    }
    sgRoot.setStartLabel("");
    sgClock.setSource();
});

const str = (s) => new BrsString(s);

function startTimer(duration = 1, repeat = true) {
    const timer = SGNodeFactory.createNode("Timer");
    timer.setValue("duration", new Float(duration));
    timer.setValue("repeat", BrsBoolean.from(repeat));
    timer.setValue("control", str("start"));
    return timer;
}

function startAnimation(duration = 10) {
    const target = SGNodeFactory.createNode("Rectangle");
    target.setValue("id", str("box"));
    const anim = SGNodeFactory.createNode("Animation");
    anim.setValue("duration", new Float(duration));
    const interp = SGNodeFactory.createNode("FloatFieldInterpolator");
    interp.setValue("fieldToInterp", str("box.opacity"));
    interp.setValue("key", new RoArray([new Float(0), new Float(1)]));
    interp.setValue("keyValue", new RoArray([new Float(0), new Float(1)]));
    anim.appendChildToParent(interp);
    target.appendChildToParent(anim);
    anim.setValue("control", str("start"));
    anim.target = target;
    return anim;
}

function harness() {
    return SGNodeFactory.createNode("BrsLeftovers");
}

function act(node, action) {
    node.setValue("action", str(action));
    return node.getValueJS("result");
}

describe("BrsLeftovers", () => {
    test("is created by name, like a node on a device would not be", () => {
        const node = harness();
        expect(node).toBeDefined();
        expect(node.nodeSubtype).toBe("BrsLeftovers");
    });

    test("reports only what started after the mark and is still running", () => {
        const before = startTimer();
        const h = harness();
        act(h, "mark");
        const after = startTimer();
        const stoppedAgain = startTimer();
        stoppedAgain.setValue("control", str("stop"));
        const anim = startAnimation();

        const result = act(h, "report");
        expect(result.timers).toBe(1);
        expect(result.animations).toBe(1);
        expect(result.tasks).toBe(0);
        expect(result.total).toBe(2);
        expect(result.stopped).toBe(false);
        expect(before.getValueJS("control")).toBe("start");
        expect(after.getValueJS("control")).toBe("start");
        expect(anim.getValueJS("state")).toBe("running");
    });

    test("stamps each item with the label of the test that was running", () => {
        const h = harness();
        act(h, "mark");
        h.setValue("label", str("group > first test"));
        startTimer();
        h.setValue("label", str("group > second test"));
        startAnimation();
        startTimer();
        h.setValue("label", str(""));
        startTimer();

        const result = act(h, "report");
        const byLabel = {};
        for (const item of result.items) {
            const key = `${item.kind}@${item.label}`;
            byLabel[key] = (byLabel[key] ?? 0) + 1;
        }
        expect(byLabel).toEqual({
            "timer@group > first test": 1,
            "timer@group > second test": 1,
            "animation@group > second test": 1,
            "timer@": 1,
        });
        expect(result.items.find((i) => i.kind === "timer").type).toBe("Timer");
    });

    test("stop stops what it names and leaves older items alone", () => {
        const older = startTimer();
        const h = harness();
        act(h, "mark");
        const timer = startTimer();
        const anim = startAnimation();

        const result = act(h, "stop");
        expect(result.stopped).toBe(true);
        expect(result.total).toBe(2);
        expect(timer.getValueJS("control")).toBe("stop");
        expect(anim.getValueJS("state")).toBe("stopped");
        expect(sgRoot.timers).not.toContain(timer);
        expect(sgRoot.animations).not.toContain(anim);
        expect(sgRoot.timers).toContain(older);
        // Nothing is left to report afterwards.
        expect(act(h, "report").total).toBe(0);
    });

    test("names each item's id, and skips ids with the ignored prefix (and never stops them)", () => {
        const h = harness();
        act(h, "mark");
        const mine = startTimer();
        mine.setValue("id", str("heartbeat"));
        const framework = startTimer(1, false);
        framework.setValue("id", str("__delay_1"));
        h.setValue("ignoreIdPrefix", str("__delay_"));

        const report = act(h, "report");
        expect(report.total).toBe(1);
        expect(report.items).toEqual([{ kind: "timer", type: "Timer", id: "heartbeat", label: "", createdLabel: "" }]);

        const stopped = act(h, "stop");
        expect(stopped.total).toBe(1);
        expect(mine.getValueJS("control")).toBe("stop");
        expect(framework.getValueJS("control")).toBe("start");
    });

    test("names the file and line of the statement that started each item", () => {
        const saved = sgRoot._interpreter;
        const at = (file, line) => ({ location: { file, start: { line, column: 1 }, end: { line, column: 9 } } });
        const h = harness();
        act(h, "mark");
        try {
            sgRoot._interpreter = at("pkg:/components/Widget.brs", 12);
            startTimer();
            sgRoot._interpreter = at("pkg:/source/tests/Thing.spec.brs", 40);
            startAnimation();
            // No usable location (line 0, or no file): the item is reported without one.
            sgRoot._interpreter = at("", 5);
            startTimer();
            sgRoot._interpreter = at("pkg:/x.brs", 0);
            startTimer();
        } finally {
            sgRoot._interpreter = saved;
        }
        const items = act(h, "report").items;
        expect(items.map((i) => [i.kind, i.file, i.line])).toEqual([
            ["timer", "pkg:/components/Widget.brs", 12],
            ["timer", undefined, undefined],
            ["timer", undefined, undefined],
            ["animation", "pkg:/source/tests/Thing.spec.brs", 40],
        ]);
    });

    test("a Timer restarted after the mark counts as started after it", () => {
        const timer = startTimer();
        const h = harness();
        act(h, "mark");
        expect(act(h, "report").total).toBe(0);
        timer.setValue("control", str("start"));
        expect(act(h, "report").timers).toBe(1);
    });

    test("mark is readable as an integer field", () => {
        const h = harness();
        startTimer();
        act(h, "mark");
        expect(h.getValueJS("mark")).toBe(sgRoot.leftoverMark);
    });

    test("an item started under a later label also reports the label it was created under", () => {
        const h = harness();
        act(h, "mark");
        h.setValue("label", str("builder > builds a widget"));
        const timer = SGNodeFactory.createNode("Timer");
        timer.setValue("duration", new Float(1));
        const anim = SGNodeFactory.createNode("Animation");
        h.setValue("label", str("unrelated > sets a field"));
        timer.setValue("control", str("start"));
        anim.setValue("control", str("start"));

        const items = act(h, "report").items;
        expect(items.map((i) => [i.kind, i.label, i.createdLabel])).toEqual([
            ["timer", "unrelated > sets a field", "builder > builds a widget"],
            ["animation", "unrelated > sets a field", "builder > builds a widget"],
        ]);
    });

    test("an animation the container starts reports the container's start location, or none", () => {
        const saved = sgRoot._interpreter;
        const at = (file, line) => ({ location: { file, start: { line, column: 1 }, end: { line, column: 9 } } });
        const h = harness();
        act(h, "mark");
        const make = (type, ...children) => {
            const node = SGNodeFactory.createNode(type);
            children.forEach((c) => node.appendChildToParent(c));
            return node;
        };
        const leaf = (duration) => {
            const a = SGNodeFactory.createNode("Animation");
            a.setValue("duration", new Float(duration));
            return a;
        };
        const located = make("SequentialAnimation", leaf(0.1), leaf(5));
        const unlocated = make("SequentialAnimation", leaf(0.1), leaf(5));
        const parallel = make("ParallelAnimation", leaf(5), leaf(5));
        try {
            sgRoot._interpreter = at("pkg:/components/Anim.brs", 6);
            located.setValue("control", str("start"));
            parallel.setValue("control", str("start"));
            sgRoot._interpreter = at("", 0);
            unlocated.setValue("control", str("start"));
            // The first child finishes and the engine starts the second while the interpreter is in the runner.
            fakeNow += 200;
            sgRoot._interpreter = at("pkg:/source/rooibos/TestRunner.brs", 224);
            sgRoot.processAnimations();
            sgRoot.processAnimations();
        } finally {
            sgRoot._interpreter = saved;
        }
        const second = (seq) => seq.children[1];
        const report = act(h, "report").items;
        expect(second(located).startFile).toBe("pkg:/components/Anim.brs");
        expect(second(located).startLine).toBe(6);
        expect(second(unlocated).startFile).toBeUndefined();
        expect(second(unlocated).startLine).toBeUndefined();
        for (const child of parallel.children) {
            expect([child.startFile, child.startLine]).toEqual(["pkg:/components/Anim.brs", 6]);
        }
        expect(report.some((i) => i.file === "pkg:/source/rooibos/TestRunner.brs")).toBe(false);
    });
});
