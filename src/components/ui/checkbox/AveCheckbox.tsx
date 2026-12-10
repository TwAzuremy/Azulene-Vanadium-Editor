import "./ave-checkbox.scss";
import { cssTimeToSeconds, getCssVar } from "@lib/dom/css.ts";
import { combinedClassName } from "@lib/dom/className.ts";
import { isMotionCollapsed } from "@lib/dom/motion.ts";
import React, { forwardRef, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { ComponentSize } from "@type/components/component.type.ts";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { gsap } from "gsap";
import AveCheckboxGroup, { AVE_CHECKBOX_BRAND } from "./AveCheckboxGroup.tsx";

/**
 * The scalar a box contributes to an enclosing group's selection. A `number`
 * stays a number in the selection — only the DOM input's `value` is a string.
 */
export type AveCheckboxValue = string | number;

/** Native `<input>` attributes; the ones redefined below are omitted from it. */
type NativeCheckboxProps = React.InputHTMLAttributes<HTMLInputElement>;

/**
 * Props of {@link AveCheckbox}.
 *
 * Every native `<input type="checkbox">` attribute is forwarded to the real
 * input except the ones redefined here: `type` (always a checkbox), `size`
 * (visual scale, not the native character width), `value` (also the box's
 * identity inside a group) and `onChange` (runs before
 * {@link AveCheckboxProps.onCheck}).
 */
export type AveCheckboxProps = {
    /**
     * Visual size of the label. The box follows one step behind, so a `"large"`
     * checkbox grows to a 1.5rem icon instead of a 2rem one.
     *
     * @default "medium"
     */
    size?: ComponentSize;

    /**
     * Position of this box inside a wholesale group change ("select all").
     *
     * Only a bulk change arrives with this set — a single click has nothing to
     * sequence against — and the group sets it to the box's index. The delay is
     * capped by the group, so a long list does not turn "select all" into slow
     * motion.
     *
     * @default 0
     */
    staggerIndex?: number;

    /**
     * The value this box contributes to an enclosing {@link AveCheckboxGroup}.
     * It doubles as the native form value, so it must stay unique among
     * siblings.
     *
     * Inside a group an omitted value falls back to the child index; a
     * standalone box is submitted by the browser as `"on"`.
     */
    value?: AveCheckboxValue;

    /**
     * Controlled checked state. The box only changes after this prop changes:
     * {@link AveCheckboxProps.onCheck} still reports the requested value, so a
     * parent that rejects the change leaves the icon untouched.
     */
    checked?: boolean;

    /** Initial state of an uncontrolled box; ignored when `checked` is set. */
    defaultChecked?: boolean;

    /**
     * Shows the mixed state: the native input reports `indeterminate` and the
     * icon draws a dash instead of the tick. It outranks `checked` visually but
     * changes neither `checked` nor the form value.
     *
     * @default false
     */
    indeterminate?: boolean;

    /**
     * Native change handler. Runs before {@link AveCheckboxProps.onCheck}, so
     * ordering between the two is predictable.
     */
    onChange?: React.ChangeEventHandler<HTMLInputElement>;

    /**
     * Called with the value the user asked for and the native event.
     *
     * In controlled usage this fires even when the parent does not update
     * `checked`; the box itself then stays as it was.
     */
    onCheck?: (checked: boolean, event: React.ChangeEvent<HTMLInputElement>) => void;
} & Omit<
    NativeCheckboxProps,
    "type" | "size" | "value" | "checked" | "defaultChecked" | "onChange"
>;

/** `document.createElement` cannot build SVG nodes. */
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/**
 * The `check-square` icon draws its frame with the top-right corner cut away:
 * the top edge stops at (16, 3) and the right edge resumes at (21, 12). The
 * unchecked state bridges those two open ends with a synthetic path ("seal"),
 * so the box reads as a closed square; checking retracts the seal and leaves
 * the icon's own path — notch included — as the checked state.
 *
 * The corner radius matches the icon's other 2-unit rounded corners.
 */
const SEAL_CORNER_RADIUS = 2;

/** Marks the injected seal so StrictMode's remount reuses it instead of stacking. */
const SEAL_ATTRIBUTE = "data-ave-checkbox-seal";

/**
 * Timing comes from the theme rather than from hardcoded seconds, so the box
 * follows a change to the design tokens. The frame opens first, then the tick
 * stretches out behind it; the medium step is the longer of the two, which is
 * what the slower draw-on needs.
 */
const SEAL_DURATION_VAR = "--duration-fast";
const CHECK_DURATION_VAR = "--duration-base";

/** Token values at the time of writing, used only when a token is missing. */
const SEAL_DURATION_FALLBACK = 0.2;
const CHECK_DURATION_FALLBACK = 0.3;

/** The tick starts while the frame is still opening, hence the overlap. */
const CHECK_DELAY = 0.12;

/**
 * Gap between two boxes in a group-wide change (see `staggerIndex`). A single
 * click never reads it, so the token can stay a plain design value.
 */
const STAGGER_VAR = "--motion-stagger";
const STAGGER_FALLBACK = 0.024;

/**
 * Resolves a duration token on `el` to the seconds GSAP expects. A subtree may
 * override the token, so the lookup runs on the icon rather than on `:root`.
 */
function readDuration(token: string, el: Element, fallback: number): number {
    return cssTimeToSeconds(getCssVar(token, el), el) ?? fallback;
}

/**
 * Icon size per label size. The icon only steps up at `"large"`: at 0.75rem and
 * 0.875rem text a 1rem box already reads right, while the 1rem `"large"` label
 * would dwarf it.
 */
const ICON_SIZE: Record<ComponentSize, ComponentSize> = {
    small: "small",
    medium: "small",
    large: "medium",
};

/**
 * Derives the seal from the frame's own open ends, which sit on the notch's two
 * edges, so the missing corner is the right angle at (start.x, end.y).
 *
 * The path runs from the frame's start (the right edge, below the notch) to the
 * frame's end (the top edge, left of the notch). Drawing it with `stroke-dash`
 * therefore eats the notch from the top edge first and leaves the right edge
 * unbroken for the whole transition — the corner widens as one notch instead of
 * the outline splitting into two collinear pieces.
 *
 * Returns `null` when the ends do not bracket a top-right notch, in which case
 * the frame is already closed and only the tick animates.
 */
function buildSealPath(frame: SVGPathElement): string | null {
    const start = frame.getPointAtLength(0);
    const end = frame.getPointAtLength(frame.getTotalLength());

    if (end.x >= start.x || end.y >= start.y) return null;

    const radius = Math.min(SEAL_CORNER_RADIUS, (start.x - end.x) / 2, (start.y - end.y) / 2);

    return [
        `M${start.x} ${start.y}`,
        `V${end.y + radius}`,
        `A${radius} ${radius} 0 0 0 ${start.x - radius} ${end.y}`,
        `H${end.x}`,
    ].join(" ");
}

/**
 * A checkbox whose `check-square` icon reacts to the real input state: unchecked
 * is a closed frame with the tick retracted inside it; checking peels the frame
 * open at its top-right corner and stretches the tick out through the gap.
 *
 * The native input is visually hidden but still takes focus and clicks, so
 * keyboard activation, label clicks and form submission all go through it.
 * `indeterminate` swaps the tick for a dash, and an enclosing
 * {@link AveCheckboxGroup} (`<AveCheckbox.Group>`) can own the checked state of
 * several boxes at once.
 */
const AveCheckbox = Object.assign(
    forwardRef<HTMLInputElement, AveCheckboxProps>(function AveCheckbox(
        {
            size = "medium",
            className,
            children,
            value,
            checked,
            defaultChecked,
            indeterminate = false,
            staggerIndex = 0,
            disabled,
            onChange,
            onCheck,
            ...props
        },
        ref,
    ) {
        const inputRef = useRef<HTMLInputElement>(null);
        const timelineRef = useRef<gsap.core.Timeline | null>(null);

        /** Pending start of a staggered draw-on, killed as soon as state moves on. */
        const staggerRef = useRef<gsap.core.Tween | null>(null);

        /**
         * Latest `staggerIndex`, readable from the memoized `applyChecked`: that
         * callback must keep its identity so the icon ref is not re-attached,
         * which rules out closing over a prop that changes.
         */
        const staggerIndexRef = useRef(staggerIndex);

        staggerIndexRef.current = staggerIndex;

        /**
         * Latest `indeterminate`, readable from the icon callback. That callback
         * must keep its identity across renders — a new one makes React detach
         * and re-attach the icon ref, which rebuilds the whole timeline for a
         * purely visual toggle.
         */
        const indeterminateRef = useRef(indeterminate);

        /** Mirrors the input state onto the icon; `immediate` skips animation. */
        const applyChecked = useCallback((checked: boolean, immediate = false) => {
            const timeline = timelineRef.current;

            if (timeline === null) return;

            // A pending stagger must never fire after the box has moved on.
            staggerRef.current?.kill();
            staggerRef.current = null;

            // Jumping `progress` (instead of playing/reversing) keeps an
            // out-of-band toggle from animating at all; reduced motion is
            // handled by the 1ms token durations the timeline is built from.
            if (immediate) {
                timeline.progress(checked ? 1 : 0);

                return;
            }

            if (!checked) {
                timeline.reverse();

                return;
            }

            // Only a wholesale group change carries an index: the boxes then
            // draw on one after the other instead of in one row. A collapsed
            // motion setting or a `0` token means the gap is gone.
            const step = readDuration(STAGGER_VAR, document.documentElement, STAGGER_FALLBACK);
            const delay = staggerIndexRef.current * step;

            if (delay <= 0 || isMotionCollapsed()) {
                timeline.play();

                return;
            }

            staggerRef.current = gsap.delayedCall(delay, () => {
                // The input is the authority: a quick second click may have
                // unchecked the box while the stagger was still waiting.
                if (inputRef.current?.checked === true) timeline.play();
            });
        }, []);

        /**
         * Sets up the seal and the draw-on strokes once the lazily loaded icon
         * mounts. The ref callback runs before paint, so the box is already
         * closed and the tick already hidden on its first frame. `AveIcon`
         * reports the same element again for StrictMode's remount, so the build
         * is idempotent: the previous timeline is dropped and the existing seal
         * reused rather than appending a second one.
         */
        const setupIcon = useCallback(
            (svg: SVGSVGElement) => {
                const isChecked = inputRef.current?.checked ?? false;
                const frame = svg.querySelector<SVGPathElement>(`path:not([${SEAL_ATTRIBUTE}])`);
                const check = svg.querySelector<SVGPolylineElement>("polyline");

                if (frame === null || check === null) return;

                timelineRef.current?.kill();
                timelineRef.current = null;

                let seal = svg.querySelector<SVGPathElement>(`path[${SEAL_ATTRIBUTE}]`);

                if (seal === null) {
                    const path = buildSealPath(frame);

                    if (path === null) return;

                    seal = document.createElementNS(SVG_NAMESPACE, "path");
                    seal.setAttribute("d", path);
                    seal.setAttribute(SEAL_ATTRIBUTE, "");
                    svg.appendChild(seal);
                }

                const sealLength = seal.getTotalLength();
                const checkLength = check.getTotalLength();

                // Unchecked is the resting state: the seal is fully drawn and
                // the tick fully retracted, so both start at their hidden end.
                gsap.set(seal, {
                    strokeDasharray: `${sealLength} ${sealLength}`,
                    strokeDashoffset: 0,
                });
                gsap.set(check, {
                    strokeDasharray: `${checkLength} ${checkLength}`,
                    strokeDashoffset: checkLength,
                    opacity: 0,
                });

                // Read once per mount: the tokens are inherited values that the
                // timeline then keeps as fixed seconds. A theme or subtree
                // override is picked up on the next setup, not mid-animation.
                const sealDuration = readDuration(SEAL_DURATION_VAR, svg, SEAL_DURATION_FALLBACK);
                const checkDuration = readDuration(
                    CHECK_DURATION_VAR,
                    svg,
                    CHECK_DURATION_FALLBACK,
                );

                const timeline = gsap.timeline({ paused: true });

                // Checking opens the frame: the seal is eaten from the top edge,
                // sweeping around the corner until only the icon's own notch is
                // left. Unchecking plays this backwards, so the corner zips shut
                // as the last thing that moves.
                timeline.to(
                    seal,
                    {
                        strokeDashoffset: sealLength,
                        duration: sealDuration,
                        ease: "power2.inOut",
                    },
                    0,
                );
                // Then the tick stretches out through the opened corner. Its
                // opacity is a step, not a fade, so reversing retracts the tick
                // instead of dissolving it; it also keeps the zero-length dash
                // (a dot under round caps) from lingering inside the frame.
                timeline.set(check, { opacity: 1, immediateRender: false }, CHECK_DELAY);
                timeline.to(
                    check,
                    {
                        strokeDashoffset: 0,
                        duration: checkDuration,
                        // GSAP has no CSS `linear()` parser, so the tick lands
                        // on `back.out(2)`: 12.7% overshoot against
                        // `spring-touch`'s 12.6%, which reads as the same
                        // "snapped into place" finish. Reversing plays the
                        // same curve backwards, so unchecking still retracts
                        // smoothly instead of fading.
                        ease: "back.out(2)",
                    },
                    CHECK_DELAY,
                );

                timelineRef.current = timeline;

                applyChecked(isChecked && !indeterminateRef.current, true);
            },
            [applyChecked],
        );

        /**
         * `indeterminate` exists only as a DOM property — React emits no
         * attribute for it — so the native input is kept in sync by hand. A
         * layout effect does it before paint instead of after.
         */
        useLayoutEffect(() => {
            indeterminateRef.current = indeterminate;

            if (inputRef.current !== null) inputRef.current.indeterminate = indeterminate;
        }, [indeterminate]);

        /**
         * Runs the consumer's native handler first, then reports the requested
         * value. Only an uncontrolled box owns its state: animating here for a
         * controlled one would show a check its parent may refuse to keep, and
         * the effect below redraws it from `checked` instead.
         */
        const handleChange = useCallback(
            (event: React.ChangeEvent<HTMLInputElement>) => {
                onChange?.(event);
                onCheck?.(event.target.checked, event);

                if (checked === void 0) {
                    applyChecked(event.target.checked && !indeterminate, indeterminate);
                }
            },
            [applyChecked, checked, indeterminate, onChange, onCheck],
        );

        /**
         * Mirrors the public state onto the icon. A controlled box follows
         * `checked`, so a rejected change leaves the icon where it was; an
         * uncontrolled box follows the real input. `indeterminate` outranks both
         * and keeps the tick retracted under the dash.
         */
        useEffect(() => {
            const isChecked = checked ?? inputRef.current?.checked ?? false;

            applyChecked(isChecked && !indeterminate, indeterminate);
        }, [applyChecked, checked, indeterminate]);

        useEffect(() => {
            return () => {
                timelineRef.current?.kill();
                timelineRef.current = null;
                staggerRef.current?.kill();
                staggerRef.current = null;
            };
        }, []);

        /** Keeps the forwarded ref while exposing the node to the animation setup. */
        const setInputRef = useCallback(
            (element: HTMLInputElement | null) => {
                inputRef.current = element;

                // A replaced node starts out with the default `false` state.
                if (element !== null) element.indeterminate = indeterminateRef.current;

                if (typeof ref === "function") ref(element);
                else if (ref !== null) ref.current = element;
            },
            [ref],
        );

        return (
            <label
                className={combinedClassName(
                    "ave-checkbox",
                    `ave-checkbox__size--${size}`,
                    className,
                )}
            >
                <input
                    type="checkbox"
                    {...props}
                    checked={checked}
                    defaultChecked={defaultChecked}
                    disabled={disabled}
                    value={value}
                    onChange={handleChange}
                    ref={setInputRef}
                />
                <span className="ave-checkbox__icon">
                    <AveIcon name={"check-square"} size={ICON_SIZE[size]} onRender={setupIcon} />
                    {indeterminate ? <span className="ave-checkbox__dash" aria-hidden /> : null}
                </span>
                {children}
            </label>
        );
    }),
    { Group: AveCheckboxGroup, [AVE_CHECKBOX_BRAND]: true },
);

export default AveCheckbox;
