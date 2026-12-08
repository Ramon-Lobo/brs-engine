const path = require("path");
const brs = require("../../packages/node/bin/brs.node");

// Library-level tests for the worker host API (`executeApp`): the app runs on a
// worker_threads thread (the render thread) and SceneGraph Tasks get their own workers,
// mirroring the browser architecture. Requires `npm run build:cli`.

const deviceData = {
    developerId: "34c6fceca75e456f25e7e99531e2425c6c1de443",
    locale: "en_US",
    displayMode: "1080p",
    customFeatures: [],
    localIps: ["127.0.0.1,lo0"],
    entryPoint: true,
};

describe("worker host (executeApp)", { timeout: 30000 }, () => {
    it("runs a SceneGraph app with a Task thread and delivers events to subscribers", async () => {
        const root = path.join(__dirname, "..", "cli", "resources", "task-app");
        const payload = await brs.createPayloadFromFiles([], deviceData, undefined, root);
        payload.extensions = [brs.SupportedExtension.SceneGraph];
        payload.device.extensions = new Map([[brs.SupportedExtension.SceneGraph, "brs-sg.node.js"]]);

        const messages = [];
        brs.subscribeHost("test", (event, data) => {
            if (event === "message" && typeof data === "string" && data.startsWith("print,")) {
                messages.push(data.slice(6).trimEnd());
            }
        });
        try {
            const result = await brs.executeApp(payload);
            expect(result.exitReason).toEqual("EXIT_USER_NAV");
            expect(messages).toContain("=== Task Thread Repro ===");
            expect(messages).toContain("TASK RESULT: from-task-thread:ping");
            expect(messages).toContain("=== Task Thread Repro Complete ===");
        } finally {
            brs.unsubscribeHost("test");
        }
    });

    it("rejects a second app while one is running and supports terminateApp", async () => {
        const root = path.join(__dirname, "..", "cli", "resources", "task-app");
        const payload = await brs.createPayloadFromFiles([], deviceData, undefined, root);
        payload.extensions = [brs.SupportedExtension.SceneGraph];
        payload.device.extensions = new Map([[brs.SupportedExtension.SceneGraph, "brs-sg.node.js"]]);

        const running = brs.executeApp(payload);
        await expect(brs.executeApp(payload)).rejects.toThrow("already running");
        brs.terminateApp();
        const result = await running;
        expect(typeof result.exitReason).toEqual("string");
    });

    it("keeps cachefs: across app runs, for any developer ID, while tmp: starts empty on each launch", async () => {
        const file = path.join(__dirname, "resources", "cachefs-relaunch.brs");
        const messages = [];
        brs.subscribeHost("test", (event, data) => {
            if (event === "message" && typeof data === "string" && data.startsWith("print,")) {
                messages.push(data.slice(6).trimEnd());
            }
        });
        try {
            for (let run = 0; run < 2; run++) {
                // The second app runs under another developer ID and still shares the volume.
                const developerId = run === 0 ? deviceData.developerId : "another-developer-id";
                const payload = await brs.createPayloadFromFiles([file], { ...deviceData, developerId });
                const result = await brs.executeApp(payload);
                expect(result.exitReason).toEqual("EXIT_USER_NAV");
            }
            expect(messages).toEqual(["cachefs:false", "tmp:false", "cachefs:true", "tmp:false"]);
        } finally {
            brs.unsubscribeHost("test");
        }
    });

    it("runs an app with the app thread's young generation sized explicitly", async () => {
        const file = path.join(__dirname, "resources", "cachefs-relaunch.brs");
        const payload = await brs.createPayloadFromFiles([file], deviceData);
        const result = await brs.executeApp(payload, { youngGenerationMb: 32 });
        expect(result.exitReason).toEqual("EXIT_USER_NAV");
    });
});

describe("per-thread old-generation caps", () => {
    it("prefers the explicit option, then the environment, and ignores unusable values", () => {
        const env = { BRS_APP_HEAP_MB: "2048", BRS_TASK_HEAP_MB: "abc" };
        expect(brs.resolveHeapMb(1024, "BRS_APP_HEAP_MB", env)).toBe(1024);
        expect(brs.resolveHeapMb(undefined, "BRS_APP_HEAP_MB", env)).toBe(2048);
        expect(brs.resolveHeapMb(undefined, "BRS_TASK_HEAP_MB", env)).toBeUndefined();
        expect(brs.resolveHeapMb(undefined, "BRS_COVERAGE_TASK_HEAP_MB", env)).toBeUndefined();
        expect(brs.resolveHeapMb(0, "BRS_APP_HEAP_MB", {})).toBeUndefined();
        expect(brs.resolveHeapMb(32, "BRS_APP_HEAP_MB", {})).toBeUndefined();
    });

    it("runs an app with the app and task caps set", async () => {
        const file = path.join(__dirname, "resources", "cachefs-relaunch.brs");
        const payload = await brs.createPayloadFromFiles([file], deviceData);
        const result = await brs.executeApp(payload, { appHeapMb: 512, taskHeapMb: 256, coverageTaskHeapMb: 128 });
        expect(result.exitReason).toEqual("EXIT_USER_NAV");
    });
});

describe("app thread young generation size", () => {
    const GB = 1024 ** 3;

    it("scales the default with the memory available and keeps V8's default on small runners", () => {
        expect(brs.defaultYoungGenerationMb(2 * GB)).toBe(0);
        expect(brs.defaultYoungGenerationMb(7.7 * GB)).toBe(0);
        expect(brs.defaultYoungGenerationMb(8 * GB)).toBe(48);
        expect(brs.defaultYoungGenerationMb(32 * GB)).toBe(96);
    });

    it("prefers the explicit option, then the environment, then the memory-scaled default", () => {
        const env = { BRS_YOUNG_GEN_MB: "64" };
        expect(brs.resolveYoungGenerationMb(16, env, 32 * GB)).toBe(16);
        expect(brs.resolveYoungGenerationMb(undefined, env, 2 * GB)).toBe(64);
        expect(brs.resolveYoungGenerationMb(undefined, {}, 32 * GB)).toBe(96);
        expect(brs.resolveYoungGenerationMb(undefined, {}, 2 * GB)).toBeUndefined();
    });

    it("treats 0, negative and non-numeric values as V8's default", () => {
        expect(brs.resolveYoungGenerationMb(0, {}, 32 * GB)).toBeUndefined();
        expect(brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "0" }, 32 * GB)).toBeUndefined();
        expect(brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "-4" }, 32 * GB)).toBeUndefined();
        expect(brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "abc" }, 32 * GB)).toBeUndefined();
    });
});
