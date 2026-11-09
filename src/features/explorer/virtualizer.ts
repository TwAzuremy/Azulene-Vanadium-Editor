import { observeElementOffset } from "@tanstack/react-virtual";
import type { Virtualizer } from "@tanstack/react-virtual";

/** Row height in CSS pixels, matching `--size-component--sm`. */
export const ROW_HEIGHT = 32;

/** Rows mounted past either edge of the viewport. */
export const OVERSCAN = 18;

export const estimateRowSize = () => ROW_HEIGHT;

/**
 * Coalesces scroll notifications to at most one per animation frame.
 *
 * Dragging the scrollbar can emit several `scroll` events between two paints.
 * Without this, each event can flush a React range update, and the range
 * rendering falls behind the thumb (visible blank gaps). One update per frame
 * keeps the mounted range in step with the offset that is about to be painted.
 */
export function observeElementOffsetOnFrame(
    instance: Virtualizer<HTMLDivElement, HTMLDivElement>,
    cb: (offset: number, isScrolling: boolean) => void,
) {
    let frame = 0;
    let pending: { offset: number; isScrolling: boolean } | null = null;

    const stop = observeElementOffset(instance, (offset, isScrolling) => {
        pending = { offset, isScrolling };

        if (frame !== 0) return;

        frame = window.requestAnimationFrame(() => {
            frame = 0;

            const next = pending;
            pending = null;

            if (next) cb(next.offset, next.isScrolling);
        });
    });

    return () => {
        if (frame !== 0) {
            window.cancelAnimationFrame(frame);
            frame = 0;
        }

        pending = null;
        stop?.();
    };
}
