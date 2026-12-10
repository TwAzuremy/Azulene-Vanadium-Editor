/** Helpers shared by components that animate mount and unmount with CSS transitions. */
import { useEffect, useState } from "react";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";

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
 */
export function useEntered(): boolean {
    return useEnteredWithFrames(ENTER_FRAMES);
}

/**
 * Whether the token layer has collapsed motion to nothing.
 *
 * `index.scss` lowers every duration token to 1ms under
 * `prefers-reduced-motion: reduce`, which covers CSS transitions, WAAPI and the
 * GSAP components alike. APIs that take a `behavior` flag instead of a duration
 * — `scrollTo({ behavior: "smooth" })` — cannot read a token, so they ask this
 * instead of querying the media feature a second time.
 */
export function isMotionCollapsed(): boolean {
    const duration = stringToMilliseconds(getCssVar("--duration-base"));

    return duration !== null && duration <= 1;
}
