const fs = require("fs");
const path = require("path");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { SGNodeFactory } = scenegraph;
const { BrsDevice, BrsString, BrsBoolean, Float } = core;

function buildContent(prefix, count) {
    const root = SGNodeFactory.createNode("ContentNode");
    for (let i = 0; i < count; i++) {
        const item = SGNodeFactory.createNode("ContentNode");
        item.setValue("title", new BrsString(`${prefix}-${i}`));
        root.appendChildToParent(item);
    }
    return root;
}

const itemRect = { x: 0, y: 0, width: 100, height: 40 };
const interpreter = {};

/** Gives an item component a running repeating Timer, like an item whose init() starts one. */
function startTimerIn(itemComp) {
    const timer = SGNodeFactory.createNode("Timer");
    timer.setValue("repeat", BrsBoolean.True);
    timer.setValue("duration", new Float(0.1));
    itemComp.appendChildToParent(timer);
    timer.setValue("control", new BrsString("start"));
    return timer;
}

const lists = [
    ["MarkupGrid", (list, i) => list.renderItemComponent(interpreter, i, itemRect, 0, 1)],
    ["MarkupList", (list, i) => list.renderItemComponent(interpreter, i, itemRect, 0, 1)],
    ["TargetGroup", (list, i) => list.renderItemComponent(interpreter, i, 0, itemRect, false, false, [0, 0], 0, 1)],
];

describe("a second content set reuses the item components", () => {
    beforeAll(() => {
        const commonZip = fs.readFileSync(path.join(__dirname, "../../../packages/scenegraph/assets/common.zip"));
        BrsDevice.fileSystem.setup(commonZip.buffer, new ArrayBuffer(1024 * 1024), new ArrayBuffer(1024 * 1024));
    });

    test.each(lists)("%s keeps the node, rebinds it, and keeps its Timer running once", (type, render) => {
        const list = SGNodeFactory.createNode(type);
        list.setValue("content", buildContent("first", 3));
        for (let i = 0; i < 3; i++) {
            render(list, i);
        }
        const firstNode = list.itemComps[0];
        const timers = list.itemComps.map(startTimerIn);
        expect(list.itemComps.length).toBe(3);

        list.setValue("content", buildContent("second", 3));
        for (let i = 0; i < 3; i++) {
            render(list, i);
        }

        expect(list.itemComps.length).toBe(3);
        expect(list.itemComps[0]).toBe(firstNode);
        expect(firstNode.getValue("itemContent").getValueJS("title")).toBe("second-0");
        expect(timers.every((t) => t.getValueJS("control") === "start")).toBe(true);
    });

    test.each(lists)("%s stops the Timers of components the new content no longer needs", (type, render) => {
        const list = SGNodeFactory.createNode(type);
        list.setValue("content", buildContent("first", 3));
        for (let i = 0; i < 3; i++) {
            render(list, i);
        }
        const timers = list.itemComps.map(startTimerIn);

        list.setValue("content", buildContent("second", 1));

        expect(list.itemComps.length).toBeLessThanOrEqual(1);
        expect(timers[0].getValueJS("control")).toBe("start");
        expect(timers[1].getValueJS("control")).toBe("stop");
        expect(timers[2].getValueJS("control")).toBe("stop");
    });
});
