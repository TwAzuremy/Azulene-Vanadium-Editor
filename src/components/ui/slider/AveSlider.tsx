import "./ave-slider.scss";
import React, { useEffect, useRef, useState } from "react";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import { combinedClassName } from "@lib/dom/className.ts";

/** Step used when `step` is omitted. */
const DEFAULT_STEP = 1;

/** Length of the "landed" ring animation on the thumb, in ms (docs/motion §6.5). */
const PULSE_MS = 240;

/** Keyboard jump for `PageUp` / `PageDown`, in steps. */
const PAGE_STEPS = 10;

/**
 * Horizontal travel, in px, before a press counts as a drag instead of a click
 * on the track. Below it the thumb would fight its own slide animation.
 */
const DRAG_THRESHOLD = 3;

/**
 * Props for {@link AveSlider}.
 *
 * `min` and `max` are required: a slider without a range has no meaning, and
 * defaulting them would silently pick a domain the caller never asked for.
 */
type AveSliderProps = {
    /** Lower bound of the range. Must be finite. */
    min: number;

    /** Upper bound of the range. Must be finite and not smaller than `min`. */
    max: number;

    /**
     * Distance between two selectable values. Must be finite and greater than
     * `0`; defaults to `1`. Values are aligned to the grid that starts at `min`.
     */
    step?: number;

    /** Controlled value. Snapped into the `min`–`max` grid before it is shown. */
    value?: number;

    /** Initial value when uncontrolled; defaults to `min`, snapped. */
    defaultValue?: number;

    /** Called with the new value whenever the user changes it. */
    onChange?: (value: number) => void;

    /** Disables pointer and keyboard input. */
    disabled?: boolean;

    /** Merged onto the root element. */
    className?: string;
};

/** Number of digits after the decimal point; `0` for integers and exponentials. */
function decimalPlaces(value: number): number {
    const text = String(value);
    if (text.includes("e")) return 0;

    const dot = text.indexOf(".");

    return dot === -1 ? 0 : text.length - dot - 1;
}

/** Restricts `value` to the closed range `[min, max]`. */
function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

/**
 * A horizontal slider with a single thumb.
 *
 * The value lives in `[min, max]` on a grid whose origin is `min` and whose
 * spacing is `step`; every entry point (pointer, keyboard, `defaultValue`,
 * controlled `value`) funnels through `snap`, so the rendered value is always on
 * that grid. Bars use plain `<div>`s rather than an
 * `<input type="range">` because the thumb has to hold a tooltip, and the
 * native element cannot be styled that way across engines.
 *
 * Pointer input captures the pointer on the root, so a drag that leaves the
 * track (or the window) still updates and still ends with a `pointerup`. The
 * pointer's offset is measured against the track, not the root: the thumb
 * overhangs both ends by half its width, and a root-relative ratio would put
 * the exact bounds slightly off the ends.
 *
 * Keyboard support matches `<input type="range">`: arrows step by `step`,
 * `Home` / `End` jump to the bounds and `PageUp` / `PageDown` by
 * {@link PAGE_STEPS} steps.
 *
 * Hovering anywhere on the slider reveals the value tooltip, not just the
 * thumb: the control is one hit area and the thumb is a small target.
 */
function AveSlider({
    min,
    max,
    step = DEFAULT_STEP,
    value,
    defaultValue,
    onChange,
    disabled = false,
    className,
    ...props
}: AveSliderProps) {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
        throw new Error("[AveSlider] `min` and `max` must be finite numbers.");
    }
    if (min > max) {
        throw new Error("[AveSlider] `min` must not be greater than `max`.");
    }
    if (!Number.isFinite(step) || step <= 0) {
        throw new Error("[AveSlider] `step` must be a finite number greater than 0.");
    }

    /** Digits kept when snapping, so `0.1` steps do not render `0.30000000000000004`. */
    const precision = Math.max(decimalPlaces(step), decimalPlaces(min), decimalPlaces(max));

    /** Clamps `candidate` into range and onto the step grid. */
    function snap(candidate: number): number {
        const bounded = clamp(candidate, min, max);
        const aligned = Math.round((bounded - min) / step) * step + min;
        const clamped = clamp(aligned, min, max);
        const rounded = precision === 0 ? Math.round(clamped) : Number(clamped.toFixed(precision));

        return clamp(rounded, min, max);
    }

    const rootRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    /** Whether the thumb follows the pointer right now. */
    const draggingRef = useRef(false);
    /**
     * Whether the pointer has moved far enough to count as a drag.
     *
     * A press on the track jumps the thumb and animates that jump; only an
     * actual drag has to track the pointer one-to-one, so the no-transition
     * state is entered on the first significant move rather than on press.
     */
    const [dragging, setDragging] = useState(false);
    /** Viewport x of the press, used to tell a click apart from a drag. */
    const pressXRef = useRef(0);
    const [innerValue, setInnerValue] = useState(() => snap(defaultValue ?? min));

    /**
     * Flashed when the value is set without a drag — a keyboard step or a click
     * on the track. The attribute is dropped again once the ring has run, so the
     * next landing re-arms it; a plain boolean would not replay in that window.
     */
    const [pulse, setPulse] = useState(false);
    const pulseEndRef = useRef<number | null>(null);
    const pulseFrameRef = useRef<number | null>(null);

    /** Controlled values are snapped for display; the caller keeps ownership of the raw value. */
    const currentValue = value === undefined ? innerValue : snap(value);
    const percent = max > min ? ((currentValue - min) / (max - min)) * 100 : 0;

    /** Publishes `next`, writing local state only when uncontrolled. */
    function commit(next: number): void {
        if (next === currentValue) return;

        if (value === undefined) setInnerValue(next);
        onChange?.(next);
    }

    /**
     * Rings the thumb once. A value set without a drag has no motion of its own,
     * so the ring is what says "that key landed" (docs/motion §6.5).
     */
    function flashThumbPulse(): void {
        if (pulseEndRef.current !== null) window.clearTimeout(pulseEndRef.current);
        if (pulseFrameRef.current !== null) window.cancelAnimationFrame(pulseFrameRef.current);

        // Off, then on one frame later: a CSS animation restarts only when the
        // attribute actually leaves and comes back.
        setPulse(false);
        pulseFrameRef.current = window.requestAnimationFrame(() => {
            pulseFrameRef.current = null;
            setPulse(true);
            pulseEndRef.current = window.setTimeout(() => {
                pulseEndRef.current = null;
                setPulse(false);
            }, PULSE_MS);
        });
    }

    useEffect(() => {
        return () => {
            if (pulseEndRef.current !== null) window.clearTimeout(pulseEndRef.current);
            if (pulseFrameRef.current !== null) window.cancelAnimationFrame(pulseFrameRef.current);
        };
    }, []);

    /**
     * Converts a viewport x-coordinate into a value.
     *
     * The exact ends are returned verbatim instead of being snapped, so a range
     * whose span is not a multiple of `step` (e.g. `0`–`10` with `step: 3`) can
     * still be dragged to its `max`.
     */
    function valueAt(clientX: number): number {
        const track = trackRef.current;
        if (track === null) return currentValue;

        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return currentValue;

        const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
        if (ratio === 0) return min;
        if (ratio === 1) return max;

        return snap(min + ratio * (max - min));
    }

    function handlePointerDown(event: React.PointerEvent<HTMLDivElement>): void {
        if (disabled || event.button !== 0) return;

        rootRef.current?.focus({ preventScroll: true });

        draggingRef.current = true;
        pressXRef.current = event.clientX;

        try {
            // Capture so a drag that leaves the track keeps updating the value.
            rootRef.current?.setPointerCapture(event.pointerId);
        } catch {
            // Synthetic events and browsers refusing an inactive pointer: the
            // drag still works as long as `pointermove` keeps reaching the root.
        }

        commit(valueAt(event.clientX));
    }

    function handlePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
        if (!draggingRef.current) return;

        // A click on the track must keep its slide animation; only a real drag
        // switches the thumb to direct pointer tracking.
        if (!dragging && Math.abs(event.clientX - pressXRef.current) >= DRAG_THRESHOLD) {
            setDragging(true);
        }

        commit(valueAt(event.clientX));
    }

    function handlePointerEnd(event: React.PointerEvent<HTMLDivElement>): void {
        if (!draggingRef.current) return;

        // A press that never became a drag is a click on the track: the thumb
        // jumped, so it rings once as it lands.
        if (!dragging) flashThumbPulse();

        draggingRef.current = false;
        setDragging(false);

        try {
            rootRef.current?.releasePointerCapture(event.pointerId);
        } catch {
            // The pointer may already be gone; nothing to release then.
        }
    }

    function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
        if (disabled) return;

        // Every handled key assigns `next`; the `default` branch returns, so the
        // variable is always defined below.
        let next: number;

        switch (event.key) {
            case "ArrowRight":
            case "ArrowUp":
                next = snap(currentValue + step);
                break;
            case "ArrowLeft":
            case "ArrowDown":
                next = snap(currentValue - step);
                break;
            case "PageUp":
                next = snap(currentValue + step * PAGE_STEPS);
                break;
            case "PageDown":
                next = snap(currentValue - step * PAGE_STEPS);
                break;
            case "Home":
                next = min;
                break;
            case "End":
                next = max;
                break;
            default:
                return;
        }

        // Stops the arrow keys from scrolling an enclosing container.
        event.preventDefault();
        commit(next);
        flashThumbPulse();
    }

    return (
        <div
            className={combinedClassName("ave-slider", className)}
            data-disabled={disabled || undefined}
            data-dragging={dragging || undefined}
            data-pulse={pulse || undefined}
            role={"slider"}
            tabIndex={disabled ? -1 : 0}
            aria-orientation={"horizontal"}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={currentValue}
            aria-disabled={disabled || undefined}
            // A custom property cannot be expressed by the `CSSProperties` type.
            style={{ "--slider-progress": `${percent}%` } as React.CSSProperties}
            ref={rootRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onKeyDown={handleKeyDown}
            {...props}
        >
            <div className={"ave-slider__track"} ref={trackRef}></div>
            <div className={"ave-slider__track--active"}></div>
            <AveTooltip tip={String(currentValue)} className={"ave-slider__thumb"}>
                <div className={"ave-slider__tooltip--trigger"}></div>
            </AveTooltip>
        </div>
    );
}

export default AveSlider;
