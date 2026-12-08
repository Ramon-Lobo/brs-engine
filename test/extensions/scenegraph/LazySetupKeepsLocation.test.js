const fs = require("fs");
const path = require("path");
const scenegraph = require("../../../packages/scenegraph/lib/brs-sg.node.js");
const core = require("../../../packages/node/bin/brs.node.js");

const { sgRoot, createNode, getComponentDefinitionMap, setupInterpreterWithSubEnvs } = scenegraph;
const { BrsDevice, Interpreter } = core;

// The lazy setup of a component's script scope runs the script's statements on the caller's
// interpreter. It must not leave the caller's location or last statement pointing at the last
// statement of that script.
const COMPONENT_XML = `<?xml version="1.0" encoding="utf-8" ?>
<component name="LazyLoc" extends="Group">
    <script type="text/brightscript" uri="pkg:/components/LazyLoc.brs" />
</component>`;

const COMPONENT_BRS = `sub init()
end sub

sub otherFunction()
end sub

function lastFunction()
    return 1
end function`;

describe("lazy component setup", () => {
    beforeAll(() => {
        const commonZip = fs.readFileSync(path.join(__dirname, "../../../packages/scenegraph/assets/common.zip"));
        BrsDevice.fileSystem.setup(commonZip.buffer, new ArrayBuffer(1024 * 1024), new ArrayBuffer(1024 * 1024));
    });

    afterEach(() => {
        sgRoot.setNodeDefMap(new Map());
    });

    test("restores the interpreter's location and last statement after the first instantiation", () => {
        const dir = "pkg:/components";
        if (!BrsDevice.fileSystem.existsSync(dir)) {
            BrsDevice.fileSystem.mkdirSync(dir);
        }
        BrsDevice.fileSystem.writeFileSync(`${dir}/LazyLoc.xml`, COMPONENT_XML);
        BrsDevice.fileSystem.writeFileSync(`${dir}/LazyLoc.brs`, COMPONENT_BRS);
        const defs = getComponentDefinitionMap(BrsDevice.fileSystem);
        const interpreter = new Interpreter();
        setupInterpreterWithSubEnvs(interpreter, defs, new Map());
        sgRoot.setNodeDefMap(defs);

        const callerLocation = { file: "pkg:/source/caller.brs", start: { line: 7, column: 1 }, end: { line: 7, column: 9 } };
        interpreter.location = callerLocation;
        const callerStmt = interpreter["_lastStmt"];

        createNode("LazyLoc", interpreter);

        expect(interpreter.location).toBe(callerLocation);
        expect(interpreter["_lastStmt"]).toBe(callerStmt);
    });
});
