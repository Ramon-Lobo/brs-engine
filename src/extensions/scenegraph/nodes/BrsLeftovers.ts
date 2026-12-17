import { AAMember, BrsString, BrsType, Int32, isBrsString, toAssociativeArray } from "brs-engine";
import { Node } from "./Node";
import { sgRoot } from "../SGRoot";
import { FieldKind, FieldModel, StartStamped } from "../SGTypes";
import { SGNodeType } from ".";

/**
 * Non-device node (a real Roku has no such type, so `CreateObject("roSGNode", "BrsLeftovers")` returns
 * `invalid` there) that lets a test runner ask the simulator what a scope left running, and stop it.
 *
 * The simulator keeps a started Timer, Animation or Task alive in a registry the render loop walks, until
 * it is stopped. A device frees a Timer or Animation nobody references any more, so a test that starts
 * one and forgets it leaves it ticking (and its observers firing) into every later test here.
 *
 * Fields (all in the render thread's registry; Timers inside Task threads are not seen):
 * - `label`: set before each test; everything that starts afterwards is stamped with it.
 * - `label` is also what `createdLabel` records for a Timer or Animation when it is constructed (a Task reports its
 *   start label there); an item can be started under a later label than the one it was created under.
 * - `ignoreIdPrefix`: Timers and Animations whose `id` starts with this are not reported or stopped (a caller's
 *   own machinery, such as the test framework's one-shot Timers).
 * - `mark` (read only): `action = "mark"` stores the current start counter here.
 * - `action`: `"mark"`, `"report"` (the items started after `mark` and still running), `"stop"` (the same
 *   items, stopped without notifying observers) or `"release"` (see below). `report` and `stop` release too. Writing it fills `result`.
 * - `result`: `{ timers, animations, tasks, total, stopped, items: [{ kind, type, id, label, createdLabel, file, line }], released }`, or the
 *   same for what was stopped. `file` and `line` name the statement that started the item (the interpreter's
 *   location at that moment) and are absent when the interpreter had none.
 */
export class BrsLeftovers extends Node {
    static readonly defaultFields: FieldModel[] = [
        { name: "action", type: "string", alwaysNotify: true },
        { name: "label", type: "string" },
        { name: "mark", type: "integer", value: "0" },
        { name: "ignoreIdPrefix", type: "string" },
        { name: "result", type: "assocarray" },
    ];

    constructor(members: AAMember[] = [], readonly name: string = SGNodeType.BrsLeftovers) {
        super([], name);
        this.setExtendsType(SGNodeType.BrsLeftovers, SGNodeType.Node);
        this.registerDefaultFields(BrsLeftovers.defaultFields);
        this.registerInitializedFields(members);
    }

    setValue(index: string, value: BrsType, alwaysNotify?: boolean, kind?: FieldKind, sync: boolean = true) {
        const mapKey = index.toLowerCase();
        if (mapKey === "label" && isBrsString(value)) {
            sgRoot.setStartLabel(value.getValue());
        } else if (mapKey === "action" && isBrsString(value)) {
            const action = value.getValue().toLowerCase();
            if (action === "mark") {
                super.setValue("mark", new Int32(sgRoot.leftoverMark));
            } else if (action === "report" || action === "stop") {
                this.report(action === "stop");
            } else if (action === "release") {
                this.release();
            }
            return;
        }
        super.setValue(index, value, alwaysNotify, kind, sync);
    }

    /**
     * Lets go of what keeps detached nodes alive past their scope (see `SGRoot.releaseDetachedState`); a runner
     * calls it at a suite boundary. `result` is `{ focusReleased, hostsReleased, hostsObserving, collected }`: focus
     * pointers made weak, observing nodes freed since the last release / still alive, and whether a major
     * collection ran (only once many more observing nodes are alive than the last collection left).
     */
    private release() {
        this.ownedField("result")?.setValue(toAssociativeArray({ ...sgRoot.releaseDetachedState() }));
    }

    private report(stop: boolean) {
        const mark = this.getValueJS("mark") as number;
        const found = sgRoot.collectLeftovers(mark, this.getValueJS("ignoreIdPrefix") as string);
        const counts = { timer: 0, animation: 0, task: 0 };
        const items = found.map(({ kind, item }) => {
            counts[kind]++;
            const located = item.startFile !== undefined && item.startLine !== undefined;
            return {
                kind,
                type: (item as Node).nodeSubtype,
                id: String((item as Node).getValueJS("id") ?? ""),
                label: item.startLabel,
                createdLabel: (item as StartStamped).createdLabel ?? item.startLabel,
                ...(located ? { file: item.startFile, line: item.startLine } : {}),
            };
        });
        if (stop) {
            for (const { kind, item } of found) {
                if (kind === "animation") {
                    (item as unknown as { stop(): void }).stop();
                } else {
                    (item as Node).setValue("control", new BrsString("stop"));
                }
            }
        }
        const result = toAssociativeArray({
            timers: counts.timer,
            animations: counts.animation,
            tasks: counts.task,
            total: found.length,
            stopped: stop,
            items,
            released: { ...sgRoot.releaseDetachedState() },
        });
        const field = this.ownedField("result");
        field?.setValue(result);
    }
}
