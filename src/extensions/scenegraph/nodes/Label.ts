import { AAMember, Interpreter, BrsBoolean, BrsString, BrsType, Float, IfDraw2D, MeasuredText, Rect } from "brs-engine";
import { sgRoot } from "../SGRoot";
import { Group } from "./Group";
import { FieldKind, FieldModel } from "../SGTypes";
import { SGNodeType } from ".";

export class Label extends Group {
    static readonly defaultFields: FieldModel[] = [
        { name: "text", type: "string", value: "" },
        { name: "color", type: "color", value: "0xddddddff" },
        { name: "font", type: "font" },
        { name: "horizAlign", type: "string", value: "left" },
        { name: "vertAlign", type: "string", value: "top" },
        { name: "width", type: "float", value: "0" },
        { name: "height", type: "float", value: "0" },
        { name: "numLines", type: "integer", value: "0" },
        { name: "maxLines", type: "integer", value: "0" },
        { name: "wrap", type: "boolean", value: "false" },
        { name: "lineSpacing", type: "float", value: "0" },
        { name: "displayPartialLines", type: "boolean", value: "false" },
        { name: "ellipsizeOnBoundary", type: "boolean", value: "false" },
        { name: "truncateOnDelimiter", type: "string" },
        { name: "wordBreakChars", type: "string" },
        { name: "ellipsisText", type: "string" },
        { name: "isTextEllipsized", type: "boolean", value: "false" },
        { name: "forceUpperCase", type: "boolean", value: "false" },
    ];
    protected measured?: MeasuredText;

    constructor(initializedFields: AAMember[] = [], readonly name: string = SGNodeType.Label) {
        super([], name);
        this.setExtendsType(SGNodeType.Label, SGNodeType.Group);

        this.registerDefaultFields(Label.defaultFields);
        this.registerInitializedFields(initializedFields);
        if (this.resolution === "FHD") {
            this.setValueSilent("lineSpacing", new Float(12));
        } else {
            this.setValueSilent("lineSpacing", new Float(8));
        }
    }

    setValue(index: string, value: BrsType, alwaysNotify?: boolean, kind?: FieldKind, sync: boolean = true) {
        const fieldName = index.toLowerCase();
        // brighttest local-only patch (BRS-02): `forceUpperCase` is NOT a field of a real Roku Label. It exists
        // here as a non-device convenience and stores the uppercased text. Never offered upstream.
        if (fieldName === "text" && this.getValueJS("forceUpperCase") === true && value instanceof BrsString) {
            value = new BrsString(value.getValue().toUpperCase());
        } else if (fieldName === "forceuppercase" && value instanceof BrsBoolean && value.toBoolean()) {
            const current = this.getValueJS("text");
            if (typeof current === "string") {
                super.setValue("text", new BrsString(current.toUpperCase()));
            }
        }
        const resetFields = ["text", "font", "width", "height", "numlines", "maxlines", "wrap", "linespacing"];
        // A write that leaves the field as it was changes nothing the label's measurement reads, so it neither
        // re-measures (that measurement places the label's rects at [0,0], which is why any other write must also
        // stale the layout) nor stales it (see `Group.writesSameValue`). Only a label measured before qualifies, and
        // not a hidden one (see `Group.writesSameValue`: a hidden label is never laid out by a pass, so its [0,0]
        // measurement IS its rects).
        const sameValue =
            sgRoot.layoutShortcuts && this.measured !== undefined && this.writesSameValue(fieldName, value);
        let setDirty = true;
        if (!this.isDirty && fieldName === "text" && this.getValueJS("text") === value.toString()) {
            setDirty = false;
        }
        super.setValue(index, value, alwaysNotify, kind, sync);
        if (!sameValue && resetFields.includes(fieldName)) {
            // Reset the flag if any relevant field changed and the label is not re-measured yet
            this.setEllipsized(false);
            this.measured = undefined;
            this.getMeasured(); // force re-measure
        }
        if (!sameValue) {
            this.isDirty = setDirty;
        }
    }

    getMeasured() {
        if (this.measured === undefined) {
            const size = this.getDimensions();
            const rect: Rect = { x: 0, y: 0, ...size };
            this.measured = this.renderLabel(rect, 0, 1);
            this.setMeasuredBoundingRects(
                Math.max(this.measured.width, size.width),
                Math.max(this.measured.height, size.height)
            );
        }
        return this.measured;
    }

    protected renderNodeContent(
        interpreter: Interpreter,
        origin: number[],
        angle: number,
        opacity: number,
        draw2D?: IfDraw2D
    ) {
        if (!this.isVisible()) {
            this.updateRenderTracking(true);
            return;
        }
        const scale = this.getValueJS("scale") as number[];
        const drawTrans = this.getDrawTranslation(origin, angle, scale);
        const size = this.getDimensions();
        const rect = { x: drawTrans[0], y: drawTrans[1], width: size.width, height: size.height };
        const rotation = angle + this.getRotation();
        opacity = opacity * this.getOpacity();
        this.measured = this.renderLabel(rect, rotation, opacity, draw2D, scale);
        rect.width = Math.max(this.measured.width, size.width);
        rect.height = Math.max(this.measured.height, size.height);
        this.updateBoundingRects(rect, origin, rotation, scale);
        this.renderChildren(interpreter, drawTrans, rotation, opacity, draw2D, scale);
        this.nodeRenderingDone(origin, angle, opacity, draw2D);
    }

    protected renderLabel(rect: Rect, rotation: number, opacity: number, draw2D?: IfDraw2D, scale?: number[]) {
        const font = this.getFontForDraw("font");
        const color = this.getValueJS("color") as number;
        const textField = this.getValueJS("text") as string;
        const horizAlign = this.getValueJS("horizAlign") || "left";
        const vertAlign = this.getValueJS("vertAlign") || "top";
        const ellipsis = this.getValueJS("ellipsisText") || "...";
        const wrap = this.getValueJS("wrap") as boolean;
        const numLines = this.getValueJS("numLines") as number;
        const maxLines = this.getValueJS("maxLines") as number;
        const displayPartialLines = this.getValueJS("displayPartialLines") as boolean;
        const lineSpacing = this.getValueJS("lineSpacing") as number;

        let measured;
        if (wrap) {
            if (rect.width > 0) {
                measured = this.drawTextWrap(
                    textField,
                    font,
                    color,
                    opacity,
                    rect,
                    horizAlign,
                    vertAlign,
                    rotation,
                    ellipsis,
                    numLines,
                    maxLines,
                    lineSpacing,
                    displayPartialLines,
                    draw2D,
                    scale
                );
            } else {
                measured = { text: "", width: 0, height: 0, ellipsized: false };
            }
        } else {
            measured = this.drawText(
                textField,
                font,
                color,
                opacity,
                rect,
                horizAlign,
                vertAlign,
                rotation,
                draw2D,
                ellipsis,
                0,
                scale
            );
        }
        this.setEllipsized(measured.ellipsized);
        return measured;
    }

    protected setEllipsized(ellipsized: boolean) {
        this.ownedField("istextellipsized")?.setValue(BrsBoolean.from(ellipsized));
    }
}
