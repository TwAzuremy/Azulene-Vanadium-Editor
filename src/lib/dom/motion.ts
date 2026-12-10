/** Helpers shared by components that animate mount and unmount with CSS transitions. */
import { useEffect, useState } from "react";

/**
 * Number of frames to wait before flipping an element into its "entered" state.
 *
 * A transition only runs when the browser has a painted "before" style, so the
 * first frame after mount must be committed and styled before the destination
 * state lands. One `requestAnimationFrame` is not enough in practice: the state
 * update it schedules can be applied in the same frame as the mount, and the
 * element then appears at its final position with no transition at all. Two
 * frames is the smallest window that reliably produces a painted start state.
 */
const ENTER_FRAMES = 2;

/** {@link useEntered} with an explicit frame count, for callers that tune it. */
export function useEnteredWithFrames(frames: number): boolean {
    const [entered, setEntered] = useState(false);

    useEffect(() => {
        const handles: number[] = [];

        const step = (remaining: number): void => {
            if (remaining === 0) {
                setEntered(true);
                return;
            }

            handles.push(requestAnimationFrame(() => step(remaining - 1)));
        };

        step(frames);

        return () => {
            handles.forEach((handle) => cancelAnimationFrame(handle));
        };
    }, [frames]);

    return entered;
}

/**
 * Returns `false` on the first paint and `true` after {@link ENTER_FRAMES}
 * animation frames, for elements that mount in their hidden state and transition
 * in. Pair it with `data-entered={entered}` and a `[data-entered="true"]` rule.
 *
 * Under `prefers-reduced-motion: reduce` the tokens are 1ms, so the same code
 * path lands almost instantly — no separate branch is needed here.
 */
export function useEntered(): boolean {
    return useEnteredWithFrames(ENTER_FRAMES);
}
