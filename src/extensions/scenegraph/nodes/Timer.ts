import { AAMember, BrsInvalid, BrsString, BrsType, isBrsString, ValueKind } from "brs-engine";
import { Node } from "./Node";
import { sgRoot } from "../SGRoot";
import { sgClock } from "../SGClock";
import { FieldKind, FieldModel } from "../SGTypes";
import { SGNodeType } from ".";

export class Timer extends Node {
    static readonly defaultFields: FieldModel[] = [
        { name: "control", type: "string", value: "none", alwaysNotify: true },
        { name: "repeat", type: "boolean", value: "false" },
        { name: "duration", type: "time", value: "1.0" },
        { name: "fire", type: "object", alwaysNotify: true },
    ];

    active: boolean;
    /** Set by `sgRoot.trackTimer` when the Timer starts (see `StartStamped`). */
    startSeq = 0;
    startLabel = "";
    /** The test label current when this node was constructed (see `StartStamped`). */
    readonly createdLabel: string = sgRoot.currentStartLabel;
    startFile?: string;
    startLine?: number;
    private lastFireTime: number;
    private jsCallback?: Function;

    constructor(members: AAMember[] = [], readonly name: string = SGNodeType.Timer) {
        super([], name);
        this.setExtendsType(SGNodeType.Timer, SGNodeType.Node);
        this.lastFireTime = 0;
        this.active = false;

        this.registerDefaultFields(Timer.defaultFields);
        this.registerInitializedFields(members);
    }

    setValue(index: string, value: BrsType, alwaysNotify?: boolean, kind?: FieldKind, sync: boolean = true) {
        const mapKey = index.toLowerCase();
        const field = this.ownedField(mapKey);

        if (field && mapKey === "control" && isBrsString(value)) {
            let control = value.getValue().toLowerCase();
            if (control === "start") {
                this.lastFireTime = sgClock.perfNow();
                this.active = true;
                sgRoot.trackTimer(this);
            } else {
                // On a device any value other than "start" stops a running Timer, and one it does
                // not recognize reads back as "".
                this.active = false;
                sgRoot.releaseTimer(this);
                if (control !== "stop" && control !== "none") {
                    control = "";
                }
            }
            field.setValue(new BrsString(control));
            this.fields.set(mapKey, field);
            return;
        }
        super.setValue(index, value, alwaysNotify, kind, sync);
    }

    setCallback(callback: Function) {
        this.jsCallback = callback;
    }

    /**
     * Checks whether this Timer is due and, if so, fires it.
     * @param now The clock reading for this pass (`sgClock.perfNow()`); `SGRoot.processTimers` reads the clock once
     * per pass and again after each fire, instead of once per Timer per poll.
     * @returns True if the Timer fired
     */
    checkFire(now: number = sgClock.perfNow()) {
        if (!this.active) {
            return false;
        }
        const duration = this.readDuration();
        if ((now - this.lastFireTime) / 1000 >= duration) {
            this.lastFireTime = now;
            this.active = this.getValueJS("repeat") as boolean;
            this.ownedField("fire")?.setValue(BrsInvalid.Instance);
            if (this.jsCallback) {
                this.jsCallback();
            }
            // A one-shot Timer reads "stop" after its fire observers run, unless one of them wrote
            // `control` (a restart keeps it running).
            if (!this.active && this.getValueJS("control") === "start") {
                this.setValue("control", new BrsString("stop"));
            }
            return true;
        }
        return false;
    }

    /**
     * Reads `duration` without the string/boxing round trip of `getValueJS`: this runs for every running Timer on
     * every poll of the scene loop (the frame-cap wait spins on it), so the plain number case is read directly.
     */
    private readDuration(): number {
        const value = this.resolveField("duration")?.getValue();
        if (
            value &&
            (value.kind === ValueKind.Float || value.kind === ValueKind.Double || value.kind === ValueKind.Int32)
        ) {
            return value.getValue();
        }
        return this.getValueJS("duration") as number;
    }
}
