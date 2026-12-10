import "./ave-color-picker.scss";
import React, { useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveInput from "@ui/input/AveInput.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { ComponentSize } from "@type/components/component.type.ts";
import { combinedClassName } from "@lib/dom/className.ts";
import { usePickColor } from "@/hooks/usePickColor.ts";
import { notification } from "@/stores/notification.ts";
import { log } from "@/log/log.ts";
import {
    alphaPosition,
    DEFAULT_COLOR,
    huePosition,
    panelPosition,
    parseColor,
    toCssColor,
    toRgbColor,
    type HsvColor,
} from "@lib/color/color.ts";

/** One of the three draggable tracks; the panel moves on two axes, the bars on one. */
type DragTarget = "panel" | "hue" | "alpha";

/** Props of {@link AveColorPicker}; native `<div>` attributes are forwarded. */
export type AveColorPickerProps = {
    /** Visual size of the field and its controls. Defaults to `"medium"`. */
    size?: ComponentSize;

    /**
     * Whether the picker carries opacity: renders the alpha bar and keeps the
     * alpha of typed colours. When `false`, alpha is never read — a typed
     * `rgba(…, 0.5)` is used as fully opaque and the value stays `rgb()`.
     *
     * @default true
     */
    allowAlpha?: boolean;

    /** Controlled colour, as any text {@link parseColor} accepts. */
    value?: string;

    /** Initial colour of an uncontrolled picker. Defaults to opaque white. */
    defaultValue?: string;

    /**
     * Called with the colour as `rgb(r, g, b)`, or `rgba(r, g, b, a)` once it is
     * translucent.
     */
    onChange?: (value: string) => void;

    /** Disables the sliders, the eyedropper and the text field. */
    disabled?: boolean;

    /** Extra class name, merged after `ave-color-picker`. */
    className?: string;
} & Omit<
    React.HTMLAttributes<HTMLDivElement>,
    "onChange" | "defaultValue" | "className" | "children"
>;

/** Keeps a ratio inside its track. */
function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

/** Position of a handle as a percentage of the track it slides on. */
function toPercent(ratio: number): string {
    return `${(clamp01(ratio) * 100).toFixed(3)}%`;
}

/**
 * Colour field with a saturation/value square, hue and alpha bars, an
 * eyedropper button and a text field.
 *
 * The square maps linearly to saturation (x) and value (y), so the handle follows
 * the pointer exactly and the canvas can be painted with the hue alone. Every
 * change is reported as a CSS `rgb()` / `rgba()` string through
 * {@link AveColorPickerProps.onChange} and painted into the swatch, which is the
 * block the popover is anchored to.
 *
 * The text field is deliberately unvalidated: text that does not parse is kept
 * as typed and simply ignored, and text that parses is applied immediately. It
 * accepts hex with or without `#` (3, 4, 6, 8 digits), `rgb()`/`rgba()` and
 * `hsl()`/`hsla()` with commas or spaces.
 *
 * The eyedropper button samples the screen. Inside the desktop shell it opens a
 * live session on the Rust side: the swatch and a floating readout follow the
 * pixel under the cursor, a left click confirms it and a right click or `Esc`
 * cancels. A plain browser falls back to the `EyeDropper` API, which has no
 * preview. Both paths end in one `#rrggbb` string, and a cancelled pick leaves
 * the current colour untouched.
 *
 * @example
 * ```tsx
 * <AveColorPicker defaultValue={"#166cd7"} allowAlpha onChange={save} />
 * ```
 */
function AveColorPicker({
    size = "medium",
    allowAlpha = true,
    value,
    defaultValue = toRgbColor(DEFAULT_COLOR, true),
    onChange,
    disabled = false,
    className,
    ...props
}: AveColorPickerProps) {
    const { t } = useTranslation();

    const [innerColor, setInnerColor] = useState<HsvColor>(
        () => parseColor(defaultValue, allowAlpha) ?? DEFAULT_COLOR,
    );

    /** The controlled value wins while it parses; otherwise the last local colour stays. */
    const current = (value === undefined ? null : parseColor(value, allowAlpha)) ?? innerColor;

    /** Text being typed. `null` means "show the canonical `rgb()` of `current`". */
    const [draft, setDraft] = useState<string | null>(null);

    /** Which track the current pointer drag belongs to. */
    const dragRef = useRef<DragTarget | null>(null);

    /**
     * Bumped whenever a colour is settled (drag released, sampler adopted).
     *
     * It keys the swatch, so the confirmation pop replays: a CSS animation only
     * runs once per element, and re-adding a class mid-drag would not restart it.
     */
    const [pop, setPop] = useState(0);

    const commit = useCallback(
        (next: HsvColor, options?: { keepDraft?: boolean }): void => {
            const normalized = allowAlpha ? next : { ...next, a: 1 };

            setInnerColor(normalized);
            // Typing keeps its own text: rewriting it to the canonical form would
            // move the caret while the user is still on the same word.
            if (options?.keepDraft !== true) setDraft(null);
            onChange?.(toRgbColor(normalized, allowAlpha));
        },
        [allowAlpha, onChange],
    );

    /** Reads a pointer position on `element` and moves that track's handle. */
    const applyPointer = useCallback(
        (target: DragTarget, clientX: number, clientY: number, element: Element): void => {
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return;

            const x = clamp01((clientX - rect.left) / rect.width);

            let next: HsvColor;
            if (target === "panel") {
                const y = clamp01((clientY - rect.top) / rect.height);
                next = { ...current, s: x, v: 1 - y };
            } else if (target === "hue") {
                // The bars only read the horizontal axis; a vertical wobble is ignored.
                next = { ...current, h: x * 360 };
            } else {
                next = { ...current, a: x };
            }

            // A press and the immediately following move land on the same pixel, so
            // the colour is only reported when it actually changes.
            const unchanged =
                next.h === current.h &&
                next.s === current.s &&
                next.v === current.v &&
                next.a === current.a;
            if (unchanged) return;

            commit(next);
        },
        [commit, current],
    );

    const { busy: picking, preview, pick } = usePickColor();

    /**
     * Samples the screen and adopts the colour, keeping the current alpha.
     *
     * Inside the shell this opens a live session: the swatch follows the cursor
     * through `preview` and a left click ends it. A plain browser has no preview
     * stream, so the button simply waits on `EyeDropper.open()`.
     */
    const pickFromScreen = useCallback(async (): Promise<void> => {
        const outcome = await pick();

        if (outcome.status === "unavailable") {
            notification.warning(t("ave.color_picker.unavailable"));
            return;
        }
        if (outcome.status === "cancelled") return;

        const parsed = parseColor(outcome.color, allowAlpha);
        if (parsed === null) {
            log.warn("The screen sampler returned an unreadable colour:", outcome.color);
            notification.warning(t("ave.color_picker.unavailable"));
            return;
        }

        // A screen pixel has no opacity, so only the hue, saturation and value
        // come from the sampler; alpha stays whatever is selected.
        commit({ ...parsed, a: allowAlpha ? current.a : 1 });
        setPop((value) => value + 1);
    }, [allowAlpha, commit, current.a, pick, t]);

    /** Pointer down captures the pointer, so a drag that leaves the track still works. */
    function handlePointerDown(target: DragTarget) {
        return (event: React.PointerEvent<HTMLElement>): void => {
            if (disabled) return;

            event.preventDefault();
            // Capture keeps the drag alive when the pointer leaves the track. A
            // synthetic event (or a browser refusing an inactive pointer id) can
            // reject it; the drag still works while moves keep arriving.
            try {
                event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
                // Nothing to do — the handler is the only thing that needed capture.
            }
            dragRef.current = target;
            applyPointer(target, event.clientX, event.clientY, event.currentTarget);
        };
    }

    function handlePointerMove(target: DragTarget) {
        return (event: React.PointerEvent<HTMLElement>): void => {
            if (dragRef.current !== target) return;

            applyPointer(target, event.clientX, event.clientY, event.currentTarget);
        };
    }

    function handlePointerUp(): void {
        // Only a real drag settles a colour: `pointerup` also arrives for a
        // click that never moved the handle.
        if (dragRef.current === null) return;

        dragRef.current = null;
        setPop((value) => value + 1);
    }

    const panel = panelPosition(current);
    const hue = huePosition(current);
    const alpha = alphaPosition(current);

    const cssColor = toCssColor(current, allowAlpha);
    const text = toRgbColor(current, allowAlpha);

    /** The hue square: hue as a CSS variable the stylesheet reads for both washes. */
    const selectorStyle = useMemo(
        () => ({ "--hue": `${current.h.toFixed(2)}` }) as React.CSSProperties,
        [current.h],
    );

    return (
        <div
            className={combinedClassName(
                "ave-color-picker",
                `ave-color-picker__size--${size}`,
                className,
            )}
            data-disabled={disabled || undefined}
            {...props}
        >
            {/* Portalled: the picker often sits at the bottom of a scrolling
                settings page, where an in-flow panel would be clipped by the
                scroller and would extend its scrollable area. */}
            <AvePopover placement={"bottom"} alignment={"start"} portal={true}>
                <AvePopover.Content>
                    <div className={"ave-color-picker__block"}>
                        <span
                            key={pop}
                            className={"ave-color-picker__swatch"}
                            data-pop={pop > 0 || undefined}
                            style={{ background: (picking && preview) || cssColor }}
                        />
                    </div>
                </AvePopover.Content>
                <AvePopover.Trigger className={"ave-color-picker__popover"}>
                    <div className={"ave-color-picker__selector"} style={selectorStyle}>
                        <div
                            className={"ave-color-picker__selector__panel"}
                            onPointerDown={handlePointerDown("panel")}
                            onPointerMove={handlePointerMove("panel")}
                            onPointerUp={handlePointerUp}
                            onPointerCancel={handlePointerUp}
                        >
                            <div
                                className={"ave-color-picker__selector__slider"}
                                style={{
                                    left: toPercent(panel.x),
                                    top: toPercent(panel.y),
                                }}
                            />
                        </div>
                        <AveButton
                            className={"ave-color-picker__selector__picker"}
                            icon={<AveIcon name={"eyedropper"} />}
                            size={size}
                            type={"button"}
                            disabled={disabled || picking}
                            aria-label={t("ave.color_picker.pick")}
                            onClick={() => void pickFromScreen()}
                        />
                        <div className={"ave-color-picker__selector__bar"}>
                            <div
                                className={"ave-color-picker__selector__hue"}
                                onPointerDown={handlePointerDown("hue")}
                                onPointerMove={handlePointerMove("hue")}
                                onPointerUp={handlePointerUp}
                                onPointerCancel={handlePointerUp}
                            >
                                <div
                                    className={"ave-color-picker__selector__slider"}
                                    data-track={"hue"}
                                    style={{
                                        left: toPercent(hue),
                                        top: "50%",
                                        background: `hsl(${current.h} 100% 50%)`,
                                    }}
                                />
                            </div>
                            {allowAlpha && (
                                <div
                                    className={"ave-color-picker__selector__alpha"}
                                    onPointerDown={handlePointerDown("alpha")}
                                    onPointerMove={handlePointerMove("alpha")}
                                    onPointerUp={handlePointerUp}
                                    onPointerCancel={handlePointerUp}
                                >
                                    <div
                                        className={"ave-color-picker__selector__slider"}
                                        data-track={"alpha"}
                                        style={{
                                            left: toPercent(alpha),
                                            top: "50%",
                                            background: cssColor,
                                        }}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </AvePopover.Trigger>
            </AvePopover>
            <AveInput
                className={"ave-color-picker__input"}
                placeholder={t("ave.color_picker.placeholder")}
                size={size}
                disabled={disabled}
                value={draft ?? text}
                allowClear={false}
                onChange={(event) => {
                    const next = event.currentTarget.value;
                    setDraft(next);

                    // Invalid text is kept but not applied: the field is the user's
                    // scratch pad until they finish typing something that parses.
                    const parsed = parseColor(next, allowAlpha);
                    if (parsed !== null) commit(parsed, { keepDraft: true });
                }}
                onBlur={() => setDraft(null)}
            />
            {/*
             * The hint sits outside the popover on purpose: the popover closes
             * as soon as the pointer leaves it, and the user is about to move
             * the pointer across the whole screen. It waits for the first sample
             * so the browser fallback, which has no preview stream, stays silent.
             */}
            {picking &&
                preview !== null &&
                createPortal(
                    <div className={"ave-color-picker__hud"} role={"status"}>
                        <span
                            className={"ave-color-picker__hud__swatch"}
                            style={{ background: preview }}
                        />
                        <span className={"ave-color-picker__hud__value"}>{preview}</span>
                        <span className={"ave-color-picker__hud__hint"}>
                            {t("ave.color_picker.picking")}
                        </span>
                    </div>,
                    document.body,
                )}
        </div>
    );
}

export default AveColorPicker;
