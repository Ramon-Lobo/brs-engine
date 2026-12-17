const path = require("path");
const { exec, brsCliPath } = require("./cli-test-utils");

// On a device, a node made with createObject("roSGNode", ...) from a component's scope reports that
// component as getParent() before it is appended anywhere. It is a back-pointer only: the creator does
// not hold it as a child, the first explicit reparenting replaces it, and removing the node from that
// parent leaves it without one. Verified on a device for component init, callFunc and observer
// callbacks and the scene root; Task contexts are not settled on a device and keep the old behavior.
describe("cli implicit parent of createObject nodes", () => {
    it("reports the creating component as parent until the node is reparented", async () => {
        const command = ["node", brsCliPath, "-r implicit-parent-app", "source/main.brs", "-c 0"].join(" ");

        const { stdout } = await exec(command, {
            cwd: path.join(__dirname, "resources"),
        });
        expect(stdout.split("\n").map((line) => line.trimEnd())).toEqual([
            "=== Implicit Parent Repro ===",
            // Not yet inside the new node's own init(): createObject has not returned.
            "probe init parent invalid = true",
            "init: p=creator find=F cc=0",
            "probe init parent invalid = true",
            "callFunc: p=creator find=F cc=0",
            "probe init parent invalid = true",
            "observer: p=creator find=F cc=0",
            "content: p=creator find=F cc=0",
            "after creator removeChildren: p=creator find=F cc=0",
            "appended elsewhere, parent is new = true",
            "after removeChild: p=inv",
            "probe init parent invalid = true",
            "appended to creator: p=creator find=T cc=1",
            "after creator removeChild: p=inv",
            "main thread: p=inv",
            "probe init parent invalid = true",
            "scene root: Group:p=scene ContentNode:p=scene Probe:p=scene cc=0 was 0",
            "=== Implicit Parent Repro Complete ===",
            "------ Finished 'main.brs' execution [EXIT_USER_NAV] ------",
            "",
            "",
        ]);
    }, 30000);
});
