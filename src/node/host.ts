/*---------------------------------------------------------------------------------------------
 *  BrightScript Engine (https://github.com/lvcabral/brs-engine)
 *
 *  Copyright (c) 2019-2026 Marcelo Lv Cabral. All Rights Reserved.
 *
 *  Licensed under the MIT License. See LICENSE in the repository root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as os from "node:os";
import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { ImageData as NodeImageData } from "canvas";
import {
    AppExitReason,
    AppPayload,
    DataBufferIndex,
    DataBufferSize,
    DataType,
    DebugCommand,
    getCacheVolume,
    isAppData,
    isExtensionInfo,
    isFrameData,
    isWorkerReady,
    isGraphicsData,
    isNDKStart,
    isRegistryData,
    isChannelCredData,
    isTaskData,
    isThreadUpdate,
    RegistryInitialSize,
    RegistryMaxSize,
    ChannelCredInitialSize,
    ChannelCredMaxSize,
    TaskState,
} from "../core/common";
import SharedObject from "../core/SharedObject";
import { handleTaskData, handleThreadUpdate, initTaskModule, resetTasks } from "./task";
import { connectBackground, stopBackground } from "./backgroundHost";
import { trackWorkerLoad, waitForWorkerLoad } from "./workerLoad";

/**
 * Node worker host: runs a BrightScript app on a dedicated `worker_threads` thread (the render
 * thread) and spawns additional worker threads for SceneGraph Tasks, mirroring the browser
 * architecture (`src/api/index.ts` + `src/api/task.ts`). The calling (main) thread stays free
 * to broker task rendezvous, relay input via the shared control array, and drive the debugger.
 */

export interface ExecuteAppOptions {
    /** Control SharedArrayBuffer (keys, sounds, debug commands). Created when not provided. */
    sharedBuffer?: SharedArrayBuffer;
    /** Absolute path to the engine bundle used as the worker entry. Defaults to this bundle. */
    workerEntry?: string;
    /**
     * Size, in MB, of the app thread's V8 young generation (the whole generation, i.e. 3 semi-spaces, passed as
     * `resourceLimits.maxYoungGenerationSizeMb`). A larger young generation means fewer scavenges and less GC
     * CPU on allocation-heavy apps, at the cost of resident memory. Only the app thread is sized: Task threads
     * keep V8's default. `0` keeps V8's default for the app thread too; when unset the value comes from the
     * `BRS_YOUNG_GEN_MB` environment variable, then from {@link defaultYoungGenerationMb}.
     */
    youngGenerationMb?: number;
    /**
     * Old-generation heap cap, in MB, of the app thread (`resourceLimits.maxOldGenerationSizeMb`). When unset it
     * comes from the `BRS_APP_HEAP_MB` environment variable; when that is not set either, V8's default applies.
     * Note that a process-wide `--max-old-space-size` flag overrides every per-thread limit.
     */
    appHeapMb?: number;
    /**
     * Old-generation heap cap, in MB, of every SceneGraph Task thread except the code coverage task. Falls back to
     * `BRS_TASK_HEAP_MB`, then to V8's default.
     */
    taskHeapMb?: number;
    /**
     * Old-generation heap cap, in MB, of the `CodeCoverage` Task thread (its live set is flat, so it can run with a
     * much smaller cap than the app thread). Falls back to `BRS_COVERAGE_TASK_HEAP_MB`, then to `taskHeapMb`.
     */
    coverageTaskHeapMb?: number;
    /**
     * Whether anything reads the `frame` events. When `false` the app thread skips the canvas read-back and the post
     * of every frame (about a tenth of its time on a screen that repaints often), and a frame is only produced when
     * {@link requestFrame} asks for one. Defaults to `true`.
     */
    frames?: boolean;
}

export interface AppResult {
    exitReason: AppExitReason;
}

type SubscribeCallback = (event: string, data?: any) => void;

// Observers Handling
const observers: Map<string, SubscribeCallback> = new Map();

/**
 * Subscribes an observer to host events (message, frame, registry, graphics, end, ...).
 * @param observerId Unique identifier for the observer
 * @param observerCallback Callback function to receive events
 */
export function subscribeHost(observerId: string, observerCallback: SubscribeCallback) {
    observers.set(observerId, observerCallback);
}

/**
 * Unsubscribes an observer from host events.
 * @param observerId Unique identifier of the observer to remove
 */
export function unsubscribeHost(observerId: string) {
    observers.delete(observerId);
}

/**
 * Notifies all subscribed observers of a host event.
 * @param eventName Name of the event
 * @param eventData Optional data associated with the event
 */
function notifyAll(eventName: string, eventData?: any) {
    for (const [_id, callback] of observers) {
        callback(eventName, eventData);
    }
}

/** Environment variable that overrides the app thread's young generation size (MB, `0` = V8 default). */
export const YOUNG_GEN_ENV = "BRS_YOUNG_GEN_MB";

/**
 * Default young generation size (MB) for the app thread, scaled with the memory the process may use: runners
 * with little memory keep V8's default (`0`), larger ones get a bigger young generation.
 * @param memoryBytes Usable memory: the smaller of physical memory and the container (cgroup) limit
 * @returns Size in MB, `0` meaning "V8 default"
 */
export function defaultYoungGenerationMb(memoryBytes: number): number {
    const gb = memoryBytes / 1024 ** 3;
    if (gb >= 16) {
        return 96;
    }
    if (gb >= 8) {
        return 48;
    }
    return 0;
}

/**
 * Resolves the young generation size for the app thread: explicit option, then the `BRS_YOUNG_GEN_MB` environment
 * variable, then the memory-scaled default.
 * @param explicit Value of {@link ExecuteAppOptions.youngGenerationMb}
 * @param env Environment to read the override from
 * @param memoryBytes Usable memory in bytes (defaults to the host's physical or container-limited memory)
 * @returns Size in MB, or `undefined` to keep V8's default
 */
export function resolveYoungGenerationMb(
    explicit?: number,
    env: NodeJS.ProcessEnv = process.env,
    memoryBytes?: number,
    warn?: (message: string) => void
): number | undefined {
    let value = explicit;
    let source = "youngGenerationMb";
    if (value === undefined && env[YOUNG_GEN_ENV] !== undefined && env[YOUNG_GEN_ENV] !== "") {
        value = parseMb(env[YOUNG_GEN_ENV]);
        source = YOUNG_GEN_ENV;
    }
    if (value === undefined) {
        const constrained = typeof process.constrainedMemory === "function" ? process.constrainedMemory() : 0;
        const physical = os.totalmem();
        // constrainedMemory() is 0 or a huge number when there is no cgroup limit
        const usable = memoryBytes ?? (constrained > 0 && constrained < physical ? constrained : physical);
        value = defaultYoungGenerationMb(usable);
    } else if (!Number.isFinite(value) || value < 0) {
        warn?.(`[host] Ignoring ${source}=${describeValue(source, value, env)}: not a size in MB, using the default.`);
    }
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/** Environment variables that cap the old generation of the app thread, Task threads and the coverage task (MB). */
export const APP_HEAP_ENV = "BRS_APP_HEAP_MB";
export const TASK_HEAP_ENV = "BRS_TASK_HEAP_MB";
export const COVERAGE_TASK_HEAP_ENV = "BRS_COVERAGE_TASK_HEAP_MB";

/**
 * Smallest old-generation cap (MB) accepted for a thread. A Task thread that only loads the engine already needs
 * between 64 and 96 MB, so a cap below this ends it with an out-of-memory error before it runs any code.
 */
export const MIN_HEAP_MB = 128;

/**
 * Parses a size given as plain decimal digits (what an environment variable carries): `"0x100"`, `"1e3"`, `"512MB"`
 * and the like are not sizes.
 * @param text Text to parse
 * @returns The number, or NaN when the text is not a plain non-negative decimal number
 */
function parseMb(text: string): number {
    return /^\s*\d+(\.\d+)?\s*$/.test(text) ? Number(text) : NaN;
}

/**
 * Text of a rejected value for a warning: the raw text for an environment variable, the number for an option.
 * @param source Option name or environment variable name
 * @param value The rejected value
 * @param env Environment the value may have come from
 * @returns Text to show
 */
function describeValue(source: string, value: number, env: NodeJS.ProcessEnv): string {
    return JSON.stringify(env[source] ?? value);
}

/**
 * Resolves one per-thread old-generation cap: explicit option, then the environment variable. An explicit option
 * of `0` means "V8's default" and, like any explicit option, beats the environment variable.
 * @param explicit Value of the matching {@link ExecuteAppOptions} field
 * @param envName Name of the environment variable that provides the fallback
 * @param env Environment to read the fallback from
 * @param warn Called with a message when a value is ignored because it is not a usable size (not `0`)
 * @returns Cap in MB (at least {@link MIN_HEAP_MB}), or `undefined` to keep V8's default
 */
export function resolveHeapMb(
    explicit: number | undefined,
    envName: string,
    env: NodeJS.ProcessEnv = process.env,
    warn?: (message: string) => void
): number | undefined {
    let value = explicit;
    let source = envName;
    if (value === undefined && env[envName] !== undefined && env[envName] !== "") {
        value = parseMb(env[envName]);
    } else if (value !== undefined) {
        source = "option for " + envName;
    }
    if (value === undefined || value === 0) {
        return undefined;
    }
    if (!Number.isFinite(value) || value < MIN_HEAP_MB) {
        const shown = explicit === undefined ? JSON.stringify(env[envName]) : String(value);
        warn?.(
            `[host] Ignoring ${source}=${shown}: a cap must be a number of MB, at least ${MIN_HEAP_MB}; V8's default applies.`
        );
        return undefined;
    }
    return Math.floor(value);
}

/**
 * Tells whether the process was started with a flag that makes V8 ignore the per-thread heap caps: Node applies a
 * process-wide `--max-old-space-size` to every thread, so a worker's `maxOldGenerationSizeMb` no longer limits it.
 * @param execArgv Node options given on the command line (`process.execArgv`)
 * @param nodeOptions Value of the `NODE_OPTIONS` environment variable
 * @returns True when the flag is present
 */
export function hasMaxOldSpaceFlag(
    execArgv: readonly string[] = process.execArgv,
    nodeOptions: string | undefined = process.env.NODE_OPTIONS
): boolean {
    const flag = /^--max[-_]old[-_]space[-_]size(=|$)/;
    return execArgv.some((arg) => flag.test(arg)) || (nodeOptions ?? "").split(/\s+/).some((arg) => flag.test(arg));
}

// App worker state
/** Configuration warnings already given in this process (see executeApp). */
const warnedConfig = new Set<string>();
let appWorker: Worker | undefined;
let currentPayload: AppPayload | undefined;
let controlArray: Int32Array | undefined;
let finishApp: ((result: AppResult) => void) | undefined;
// Reason for a host-initiated termination (home key, Ctrl+C, terminateApp caller): it
// overrides the reason the worker posts, mirroring the browser API's terminate(reason) —
// the worker only knows it was told to EXIT, not that the user pressed home.
let terminateReason: AppExitReason | undefined;
// Fallback force-terminate timer armed by terminateApp(); cleared in cleanupApp() so a graceful
// exit (the worker's own "end" message) doesn't leave a stale timer that could fire against a
// later, unrelated app run once this one has already finished.
let terminateTimer: NodeJS.Timeout | undefined;

/**
 * Executes a BrightScript app on a dedicated worker thread, with SceneGraph Task support.
 * The returned promise resolves when the app finishes (the worker posts `end,<reason>`).
 * Note: package encryption (`--pack`) is not supported here — its result is a function return
 * value, not a message; use the synchronous `executeFile` for packaging.
 * @param payload Application payload with source code, manifest and device configuration
 * @param options Optional host configuration (control buffer, worker entry path)
 * @returns Promise resolving to the app result with the exit reason
 */
export async function executeApp(payload: AppPayload, options?: ExecuteAppOptions): Promise<AppResult> {
    if (appWorker) {
        throw new Error("An app is already running on the worker host.");
    }
    const workerEntry = options?.workerEntry ?? path.join(__dirname, "brs.node.js");
    let sharedBuffer = options?.sharedBuffer;
    if (!sharedBuffer) {
        const arrayLength = DataBufferIndex + DataBufferSize;
        sharedBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * arrayLength);
        new Int32Array(sharedBuffer).fill(-1);
    }
    controlArray = new Int32Array(sharedBuffer);
    Atomics.store(controlArray, DataType.FRM, options?.frames === false ? 0 : 1);
    // Share the registry and the channel credential store across all threads (render + tasks),
    // mirroring the browser API.
    const device = payload.device;
    device.registryBuffer ??= sharedMapBuffer(device.registry, RegistryInitialSize, RegistryMaxSize);
    device.channelCredBuffer ??= sharedMapBuffer(device.channelCredentials, ChannelCredInitialSize, ChannelCredMaxSize);
    device.cacheFSBuffer = getCacheVolume(device);
    // Each configuration warning is given once per process, however many apps it runs.
    const warn = (message: string) => {
        if (!warnedConfig.has(message)) {
            warnedConfig.add(message);
            notifyAll("warning", message);
        }
    };
    const taskHeapMb = resolveHeapMb(options?.taskHeapMb, TASK_HEAP_ENV, process.env, warn);
    const coverageTaskHeapMb =
        resolveHeapMb(options?.coverageTaskHeapMb, COVERAGE_TASK_HEAP_ENV, process.env, warn) ?? taskHeapMb;
    const youngMb = resolveYoungGenerationMb(options?.youngGenerationMb, process.env, undefined, warn);
    const appHeapMb = resolveHeapMb(options?.appHeapMb, APP_HEAP_ENV, process.env, warn);
    if ((taskHeapMb || coverageTaskHeapMb || appHeapMb) && hasMaxOldSpaceFlag()) {
        warn(
            "[host] A per-thread heap cap is set, but this process runs with --max-old-space-size, which overrides " +
                "it on every thread: the caps have no effect. Drop the flag to use them."
        );
    }
    initTaskModule(sharedBuffer, workerEntry, taskNotify, { taskHeapMb, coverageTaskHeapMb });
    currentPayload = payload;
    return new Promise<AppResult>((resolve) => {
        finishApp = (result: AppResult) => {
            finishApp = undefined;
            cleanupApp().finally(() => resolve(result));
        };
        // Pipe the worker's stdout/stderr instead of inheriting the process streams: any
        // console output from inside the worker (engine diagnostics, third-party libraries)
        // must reach the host as an event, never the terminal directly — in frame-rendering
        // modes a stray write lands inside the frame region and flickers the screen.
        // Only this thread's young generation is sized (see ExecuteAppOptions.youngGenerationMb).
        const appLimits = {
            ...(youngMb ? { maxYoungGenerationSizeMb: youngMb } : {}),
            ...(appHeapMb ? { maxOldGenerationSizeMb: appHeapMb } : {}),
        };
        appWorker = new Worker(workerEntry, {
            stdout: true,
            stderr: true,
            ...(Object.keys(appLimits).length ? { resourceLimits: appLimits } : {}),
        });
        trackWorkerLoad(appWorker);
        appWorker.stdout.on("data", (chunk: Buffer) => notifyAll("stdout", chunk.toString()));
        appWorker.stderr.on("data", (chunk: Buffer) => notifyAll("stderr", chunk.toString()));
        appWorker.on("message", mainCallback);
        appWorker.on("error", (err: Error) => {
            notifyAll("error", `[host] App worker error: ${err.message}`);
            finishApp?.({ exitReason: AppExitReason.Crashed });
        });
        appWorker.postMessage(sharedBuffer);
        connectBackground(appWorker, workerEntry, (stream, text) => notifyAll(stream, text));
        appWorker.postMessage(payload);
    });
}

/**
 * Asks the running app for one frame of its current screen, delivered as a `frame` event on the app thread's next
 * frame pass. For hosts that started the app with `frames: false` and need a screenshot now and then.
 */
export function requestFrame() {
    if (controlArray && controlArray.length > DataType.FRQ) {
        Atomics.add(controlArray, DataType.FRQ, 1);
    }
}

/**
 * Requests the running app to terminate gracefully (same as the ECP `exit-app` command).
 * Falls back to hard-terminating the worker if it does not finish within the timeout.
 * @param reason Exit reason reported for this termination (default: user navigation/home)
 * @param timeoutMs How long to wait for a graceful exit before force-terminating
 */
export function terminateApp(reason: AppExitReason = AppExitReason.UserNav, timeoutMs: number = 3000) {
    if (!appWorker || !controlArray) {
        return;
    }
    terminateReason = reason;
    Atomics.store(controlArray, DataType.DBG, DebugCommand.EXIT);
    Atomics.notify(controlArray, DataType.DBG);
    terminateTimer = setTimeout(() => {
        finishApp?.({ exitReason: reason });
    }, timeoutMs);
    terminateTimer.unref();
}

/**
 * Relays task-broker events to host subscribers, escalating a dead task thread to app termination.
 *
 * A task thread that posts `end,<reason>` is gone — an uncaught error, or unwinding on a termination
 * command — and on a device the app goes with it: an uncaught error in a Task thread terminates the
 * app, and exiting the Micro Debugger a task crash opened ends it too. Only the *first* such report
 * acts, so a termination already in flight (home key, poweroff) keeps its own reason rather than
 * having it overwritten by every task unwinding behind it.
 * @param event Task broker event name.
 * @param data Event payload; the exit reason string for `appEnd`.
 */
function taskNotify(event: string, data?: any) {
    if (event === "appEnd") {
        const reason = getExitReason(String(data));
        notifyAll("debug", `[host] Task thread ended the app: ${reason}`);
        if (!terminateReason) {
            terminateApp(reason);
        }
        return;
    }
    notifyAll(event, data);
}

/**
 * Creates a buffer to share a string map across threads, seeded with its initial content.
 * @param map Initial content (empty when omitted)
 * @param initialSize Initial buffer size, in bytes
 * @param maxSize Maximum buffer size, in bytes
 * @returns The shared buffer
 */
function sharedMapBuffer(map: Map<string, string> | undefined, initialSize: number, maxSize: number) {
    const shared = new SharedObject(initialSize, maxSize);
    shared.store(Object.fromEntries(map ?? new Map()));
    return shared.getBuffer();
}

/**
 * Stops all task workers and the app worker, releasing host state.
 */
async function cleanupApp() {
    await resetTasks();
    await stopBackground();
    const worker = appWorker;
    appWorker = undefined;
    currentPayload = undefined;
    controlArray = undefined;
    terminateReason = undefined;
    clearTimeout(terminateTimer);
    terminateTimer = undefined;
    if (worker) {
        // An app that ends right after it started may still be loading (see workerLoad.ts)
        if (!(await waitForWorkerLoad(worker))) {
            notifyAll("warning", "[host] App worker did not report it had loaded, terminating it anyway");
        }
        worker.removeAllListeners();
        await worker.terminate().catch(() => {});
    }
}

/**
 * Handles messages received from the app (render thread) worker.
 * Routes frames, registry, task spawn requests and thread updates; everything else is
 * surfaced to host subscribers.
 * @param data Message posted by the app worker
 */
function mainCallback(data: any) {
    if (isWorkerReady(data)) {
        // Handled by workerLoad.ts
        return;
    } else if (isFrameData(data)) {
        // Revive the flattened frame into a real node-canvas ImageData instance. The pixels may
        // come from another JS realm (a VM-sandboxed test runner pool), where instanceof-based
        // native checks fail — rewrap them in a local Uint8ClampedArray view over the same buffer.
        let pixels: Uint8ClampedArray = data.frameData;
        if (!(pixels instanceof Uint8ClampedArray)) {
            const foreign = pixels as Uint8ClampedArray;
            pixels = new Uint8ClampedArray(foreign.buffer, foreign.byteOffset, foreign.byteLength);
        }
        notifyAll("frame", new NodeImageData(pixels, data.frameWidth, data.frameHeight));
    } else if (isRegistryData(data)) {
        notifyAll("registry", data);
    } else if (isChannelCredData(data)) {
        notifyAll("channelCredentials", data);
    } else if (isGraphicsData(data)) {
        notifyAll("graphics", data);
    } else if (isExtensionInfo(data)) {
        notifyAll("debug", `[host] Loaded Extension: ${data.name} (v${data.version}) from ${data.library}`);
    } else if (isAppData(data)) {
        notifyAll("launch", { app: data.id, params: data.params ?? new Map() });
    } else if (isTaskData(data)) {
        notifyAll("debug", `[host] Task data received from Render Thread: ${data.name}, ${TaskState[data.state]}`);
        if (currentPayload) {
            handleTaskData(data, currentPayload);
        }
    } else if (isThreadUpdate(data)) {
        notifyAll(
            "debug",
            `[host] Update received from Render thread: ${data.id}, "${data.action}" ${data.type}.${data.key}`
        );
        handleThreadUpdate(data);
    } else if (isNDKStart(data)) {
        notifyAll("ndkStart", data);
    } else if (typeof data === "string") {
        if (data.startsWith("end,")) {
            // A host-initiated termination (home key, terminateApp) reports its own reason:
            // the worker unwinds via the debugger EXIT path and would report Stopped.
            const reason = terminateReason ?? getExitReason(data.slice(4).trimEnd());
            notifyAll("message", `end,${reason}`);
            finishApp?.({ exitReason: reason });
            return;
        }
        notifyAll("message", data);
    } else if (typeof data === "object" && data !== null) {
        // Display/caption state and other component messages are host-level events in Node.
        notifyAll("component", data);
    }
}

/**
 * Converts an exit reason string posted by the worker into an AppExitReason value.
 * @param reason Exit reason text from the `end,<reason>` message
 * @returns Matching AppExitReason (or Unknown)
 */
function getExitReason(reason: string): AppExitReason {
    if (Object.values(AppExitReason).includes(reason as AppExitReason)) {
        return reason as AppExitReason;
    }
    return AppExitReason.Unknown;
}
