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

describe("registries are sets with O(1) membership", () => {
    test("starting a Timer twice tracks it once", () => {
        const before = sgRoot.trackedCounts.timers;
        const timer = startTimer();
        timer.setValue("control", str("start"));
        expect(sgRoot.trackedCounts.timers).toBe(before + 1);
        expect(sgRoot.timers.filter((t) => t === timer)).toHaveLength(1);
    });

    test("an Animation that stops itself while ticking does not make the pass skip the next one", () => {
        const first = startAnimation(1);
        const second = startAnimation(10);
        expect(sgRoot.animations).toEqual(expect.arrayContaining([first, second]));
        fakeNow += 2000; // first finishes inside this pass, second keeps running
        sgRoot.processAnimations();
        expect(first.getValueJS("state")).toBe("stopped");
        expect(sgRoot.animations).not.toContain(first);
        expect(second.getValueJS("state")).toBe("running");
        // The second animation was ticked in the same pass: its target moved off 0.
        expect(second.target.getValueJS("opacity")).toBeGreaterThan(0);
    });

    test("a Timer stopped and restarted from its own fire is visited once per pass", () => {
        const timer = SGNodeFactory.createNode("Timer");
        timer.setValue("duration", new Float(0));
        timer.fires = 0;
        timer.setCallback(() => {
            timer.fires++;
            timer.setValue("control", str("stop"));
            timer.setValue("control", str("start"));
        });
        timer.setValue("control", str("start"));
        fakeNow += 10;
        sgRoot.processTimers();
        expect(timer.fires).toBe(1);
        expect(sgRoot.timers).toContain(timer);
    });
});
