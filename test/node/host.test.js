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
        expect(brs.resolveHeapMb(64, "BRS_APP_HEAP_MB", {})).toBeUndefined();
        expect(brs.resolveHeapMb(128, "BRS_APP_HEAP_MB", {})).toBe(128);
    });

    it("treats an explicit 0 as V8's default and lets it beat the environment variable", () => {
        expect(brs.resolveHeapMb(0, "BRS_APP_HEAP_MB", { BRS_APP_HEAP_MB: "2048" })).toBeUndefined();
    });

    it("warns about a value it ignores, but not about 0 or an unset variable", () => {
        const warnings = [];
        const warn = (message) => warnings.push(message);
        for (const bad of ["512MB", "abc", "0x100", "64", "-5"]) {
            expect(brs.resolveHeapMb(undefined, "BRS_TASK_HEAP_MB", { BRS_TASK_HEAP_MB: bad }, warn)).toBeUndefined();
        }
        expect(warnings).toHaveLength(5);
        expect(warnings[0]).toContain('BRS_TASK_HEAP_MB="512MB"');
        expect(brs.resolveHeapMb(40, "BRS_TASK_HEAP_MB", {}, warn)).toBeUndefined();
        expect(warnings).toHaveLength(6);
        brs.resolveHeapMb(0, "BRS_TASK_HEAP_MB", {}, warn);
        brs.resolveHeapMb(undefined, "BRS_TASK_HEAP_MB", {}, warn);
        brs.resolveHeapMb(undefined, "BRS_TASK_HEAP_MB", { BRS_TASK_HEAP_MB: "" }, warn);
        expect(warnings).toHaveLength(6);
    });

    it("spots a process-wide --max-old-space-size flag, on the command line or in NODE_OPTIONS", () => {
        expect(brs.hasMaxOldSpaceFlag([], undefined)).toBe(false);
        expect(brs.hasMaxOldSpaceFlag(["--max-old-space-size=4096"], undefined)).toBe(true);
        expect(brs.hasMaxOldSpaceFlag([], "--foo --max-old-space-size=4096")).toBe(true);
        expect(brs.hasMaxOldSpaceFlag([], "--max_old_space_size=512")).toBe(true);
        expect(brs.hasMaxOldSpaceFlag(["--expose-gc"], "--max-semi-space-size=64")).toBe(false);
    });

    it("runs an app with the app and task caps set", async () => {
        const file = path.join(__dirname, "resources", "cachefs-relaunch.brs");
        const payload = await brs.createPayloadFromFiles([file], deviceData);
        const result = await brs.executeApp(payload, { appHeapMb: 512, taskHeapMb: 256, coverageTaskHeapMb: 128 });
        expect(result.exitReason).toEqual("EXIT_USER_NAV");
    });
});

describe("a Task thread that runs out of memory", () => {
    it("ends the app as crashed and reports the error instead of killing the host process", async () => {
        const root = path.join(__dirname, "resources", "oom-task-app");
        const payload = await brs.createPayloadFromFiles([], deviceData, undefined, root);
        payload.extensions = [brs.SupportedExtension.SceneGraph];
        payload.device.extensions = new Map([[brs.SupportedExtension.SceneGraph, "brs-sg.node.js"]]);
        const events = [];
        brs.subscribeHost("oom", (event, data) => {
            if (event === "error" || event === "warning") {
                events.push(String(data));
            }
        });
        try {
            const result = await brs.executeApp(payload, { taskHeapMb: 128 });
            expect(result.exitReason).toEqual("EXIT_BRIGHTSCRIPT_CRASH");
            expect(events.some((text) => text.includes("Task worker error") && /memory/i.test(text))).toBe(true);
        } finally {
            brs.unsubscribeHost("oom");
        }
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

    it("warns about a negative or non-numeric value, not about 0, and rejects 0x100", () => {
        const warnings = [];
        const warn = (message) => warnings.push(message);
        brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "abc" }, 32 * GB, warn);
        brs.resolveYoungGenerationMb(-4, {}, 32 * GB, warn);
        expect(brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "0x100" }, 32 * GB, warn)).toBeUndefined();
        expect(warnings).toHaveLength(3);
        expect(brs.resolveYoungGenerationMb(0, { BRS_YOUNG_GEN_MB: "64" }, 32 * GB, warn)).toBeUndefined();
        expect(warnings).toHaveLength(3);
    });

    it("treats 0, negative and non-numeric values as V8's default", () => {
        expect(brs.resolveYoungGenerationMb(0, {}, 32 * GB)).toBeUndefined();
        expect(brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "0" }, 32 * GB)).toBeUndefined();
        expect(brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "-4" }, 32 * GB)).toBeUndefined();
        expect(brs.resolveYoungGenerationMb(undefined, { BRS_YOUNG_GEN_MB: "abc" }, 32 * GB)).toBeUndefined();
    });
});

describe("worker host frame hand-off", { timeout: 30000 }, () => {
    const run = async (options, whileRunning) => {
        const file = path.join(__dirname, "resources", "frame-app.brs");
        const payload = await brs.createPayloadFromFiles([file], deviceData);
        const frames = [];
        brs.subscribeHost("frames", (event, data) => {
            if (event === "frame") {
                frames.push(data);
            }
        });
        try {
            const running = brs.executeApp(payload, options);
            if (whileRunning) {
                await whileRunning();
            }
            const result = await running;
            expect(result.exitReason).toEqual("EXIT_USER_NAV");
        } finally {
            brs.unsubscribeHost("frames");
        }
        return frames;
    };
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    it("delivers every frame by default and when a consumer is declared", async () => {
        expect((await run()).length).toBeGreaterThan(20);
        const frames = await run({ frames: true });
        expect(frames.length).toBeGreaterThan(20);
        expect(frames[0].width).toEqual(320);
        expect(frames[0].height).toEqual(180);
    });

    it("reads no frame back when nobody consumes them", async () => {
        expect(await run({ frames: false })).toHaveLength(0);
    });

    it("produces a frame on demand when frames are off", async () => {
        const frames = await run({ frames: false }, async () => {
            await sleep(600);
            brs.requestFrame();
        });
        expect(frames).toHaveLength(1);
        expect(frames[0].width).toEqual(320);
    });
});
