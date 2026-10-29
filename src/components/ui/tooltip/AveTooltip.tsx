import "./ave-tooltip.scss";
import React, { useCallback, useEffect, useRef } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { AveTextProps } from "@ui/text/AveText.tsx";
import { cssLengthToPx, getCssVar } from "@features/element/cssUtils.ts";

/** Maps to `ave-tooltip__placement--<placement>`; base geometry comes from `ave-tooltip.scss`. */
type AveTooltipPlacement = "top" | "bottom" | "left" | "right";

/** Props for {@link AveTooltip}; native `<div>` attributes pass through. */
type AveTooltipProps = {
    /**
     * Bubble content: a `string` rendered as-is (no i18next), or an `<AveText />` so it goes
     * through translation and theming.
     */
    tip: string | React.ReactElement<AveTextProps>;

    /** Side of the trigger on which the bubble appears; there is no vertical collision handling. */
    placement?: AveTooltipPlacement;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * Minimum gap, in px, between the bubble and the left/right viewport edges — the shift targets
 * this gap, since a bubble flush against the edge still looks clipped.
 */
const VIEWPORT_EDGE_PADDING = 8;

/**
 * Module-level fan-out so N mounted tooltips share one `window` resize listener;
 * attached on the first subscriber, detached when the last one leaves.
 */
const resizeSubscribers = new Set<() => void>();

/** Pending animation frame for a batched dispatch; `0` when idle. */
let resizeFrame = 0;

/**
 * Dispatches at most once per animation frame.
 *
 * `resize` can fire several times per frame, and every subscriber reads layout
 * (`getBoundingClientRect`, `offsetWidth`) and then writes `--tooltip-shift-x`.
 * The write invalidates style, so the next subscriber's read forces a reflow —
 * coalescing bounds that to one pass per frame instead of one per event.
 */
function scheduleResizeDispatch() {
    if (resizeFrame !== 0) return;

    resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;

        // Snapshot: a subscriber that unsubscribes during this pass must not
        // skip a sibling, and one that subscribes mid-pass waits for the next.
        for (const notify of Array.from(resizeSubscribers)) {
            notify();
        }
    });
}

/** Adds `notify` to the shared listener and returns its unsubscribe. */
function subscribeToWindowResize(notify: () => void): () => void {
    if (resizeSubscribers.size === 0) {
        window.addEventListener("resize", scheduleResizeDispatch);
    }
    resizeSubscribers.add(notify);

    return () => {
        resizeSubscribers.delete(notify);
        if (resizeSubscribers.size > 0) return;

        window.removeEventListener("resize", scheduleResizeDispatch);

        // Drop a dispatch that is already queued for this — now empty — batch.
        if (resizeFrame !== 0) {
            cancelAnimationFrame(resizeFrame);
            resizeFrame = 0;
        }
    };
}

/**
 * Hover tooltip: a `<div>` wrapper holding the trigger as `children` plus a `<p>` bubble,
 * with a horizontal viewport-edge correction.
 *
 * The trigger is never cloned, so it keeps its own element, handlers and refs. Visibility is
 * pure CSS (`:hover` on a direct child only, no focus state) and there is no `role="tooltip"` /
 * `aria-describedby`, so assistive tech never sees the bubble.
 *
 * Only horizontal overflow is corrected: the shift is derived from the wrapper's rect and
 * `--tooltip-distance`, written to `--tooltip-shift-x` (positive = right) and consumed by
 * `ave-tooltip.scss` via `translate`, not `transform`. Recomputed on mount, `placement` change,
 * `mouseenter` and resize — not on scroll or `tip` changes.
 *
 * `onMouseEnter` is wrapped: the shift runs before the reveal transition, then the caller's
 * handler.
 */
function AveTooltip({
                        tip,
                        placement = "top",
                        className,
                        children,
                        onMouseEnter,
                        onMouseLeave,
                        ...props
                    }: AveTooltipProps) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const textRef = useRef<HTMLParagraphElement>(null);

    /**
     * `--tooltip-distance` resolved for this element. It only changes with theme / density,
     * not per resize frame — and `getComputedStyle` is the dominant per-frame cost once a
     * resize storm fans out to N tooltips. Read once per hover session instead.
     */
    const distanceRef = useRef<number | null>(null);

    /**
     * Writes the horizontal viewport correction into `--tooltip-shift-x` on the bubble.
     *
     * Measures from the wrapper's rect, not the bubble's: while hidden the bubble still carries
     * its pre-hover `margin` (it transitions to `0` on hover), so its own rect is off by
     * `--tooltip-distance` for `left` / `right`. Idempotent — it only ever sets one value.
     */
    const updateShift = useCallback(() => {
        const wrapper = wrapperRef.current;
        const text = textRef.current;
        if (!wrapper || !text) return;

        const wrapperRect = wrapper.getBoundingClientRect();
        // Requires the bubble to stay laid out (`visibility` / `opacity`, not
        // `display: none`), otherwise the width reads 0 and no shift is applied.
        const tipWidth = text.offsetWidth;
        const viewportWidth = document.documentElement.clientWidth;

        let distance = distanceRef.current;
        if (distance === null) {
            // Resolve `--tooltip-distance` so theme / density overrides apply; a missing
            // variable resolves to 0 (bubble flush against the wrapper).
            distance = cssLengthToPx(getCssVar("--tooltip-distance", wrapper), wrapper);
            distanceRef.current = distance;
        }

        let tipLeft: number;
        switch (placement) {
            case "left":
                tipLeft = wrapperRect.left - distance - tipWidth;
                break;
            case "right":
                tipLeft = wrapperRect.right + distance;
                break;
            default:
                tipLeft = wrapperRect.left + wrapperRect.width / 2 - tipWidth / 2;
                break;
        }

        const tipRight = tipLeft + tipWidth;
        let shift = 0;

        // Left overflow wins when both edges are violated; the `else if` makes that explicit.
        if (tipLeft < VIEWPORT_EDGE_PADDING) {
            shift = VIEWPORT_EDGE_PADDING - tipLeft;
        } else if (tipRight > viewportWidth - VIEWPORT_EDGE_PADDING) {
            shift = viewportWidth - VIEWPORT_EDGE_PADDING - tipRight;
        }

        text.style.setProperty("--tooltip-shift-x", `${shift}px`);
    }, [placement]);

    /** Shift first (before the reveal transition starts), then the caller's handler. */
    const handleMouseEnter = (event: React.MouseEvent<HTMLDivElement>) => {
        // Invalidate the cached distance: the theme / density may have changed since the
        // previous hover, and the user is about to look at the result.
        distanceRef.current = null;

        updateShift();
        onMouseEnter?.(event);
    };

    // Recompute on mount and on `placement` change (`updateShift`'s identity).
    useEffect(() => {
        updateShift();
    }, [updateShift]);

    // Shared `window` listener; re-targets because `updateShift` changes identity with `placement`.
    useEffect(() => subscribeToWindowResize(updateShift), [updateShift]);

    // A visible bubble whose content just changed (e.g. locale switch) keeps the old
    // `--tooltip-shift-x` until the next mouseenter; fix it as soon as the new text is laid out.
    useEffect(() => {
        if (wrapperRef.current?.matches(":hover")) {
            updateShift();
        }
    }, [tip, updateShift]);

    return (
        <div
            className={combinedClassName(
                "ave-tooltip",
                `ave-tooltip__placement--${placement}`,
                className,
            )}
            ref={wrapperRef}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={onMouseLeave}
            {...props}
        >
            {children}
            <p ref={textRef} className={"ave-tooltip__text"}>
                {tip}
            </p>
        </div>
    );
}

export default AveTooltip;
