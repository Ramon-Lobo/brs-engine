const { execute, createMockStreams, resourceFile, allArgs } = require("./E2ETests");

/**
 * Built-in methods are defined once per component class and bound to an instance on first use.
 * The expected output below was captured from the build before that change (every instance owned
 * its own Callables), so this proves scripts see no difference.
 */
describe("end to end methods shared per component class", () => {
    let outputStreams;

    beforeAll(() => {
        outputStreams = createMockStreams();
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    afterAll(() => {
        vi.restoreAllMocks();
    });

    test("shared-methods.brs", async () => {
        await execute([resourceFile("shared-methods.brs")], outputStreams);

        expect(
            allArgs(outputStreams.stdout.write)
                .join("")
                .split("\n")
                .map((line) => line.trimEnd())
        ).toEqual(EXPECTED);
    });
});

const EXPECTED = ` 1 3
 1 3
 2 3 9 3
 3 5 10 21
FunctionInvalid
false
Functiontrue
 8truetrue
 8 5
mine 1
1.52.53true
 1.25 7.5
 4 0004
 5 2hexy
<Interface: ifAssociativeArray><Interface: ifEnum>invalid
<Interface: ifAssociativeArray><Interface: ifArray>invalid
 1 3 8false
 3 5
 2 1az
oneonetwofalsetrue
 2 0 2falsetrue
Function Call Operator ( ) attempted on non-function.
Type Mismatch.: Provided arguments don't match push's signature.
    function push(talue as Dynamic) as Void:
        * push requires at least 1 argument(s), but received 0.
`.split("\n");
