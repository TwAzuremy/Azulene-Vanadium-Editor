import "./ave-tooltip.scss";
import React, { useCallback, useEffect, useRef } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { AveTextProps } from "@ui/text/AveText.tsx";
import { cssLengthToPx, getCssVar } from "@features/element/cssUtils.ts";

/**
 * Where the tooltip bubble is positioned relative to its trigger.
 *
 * Maps to the BEM modifier `ave-tooltip__placement--<placement>`. The base
 * position (offset, arrow direction, the direction of the reveal transition)
 * comes from `ave-tooltip.scss`; this component only adds a **horizontal**
 * correction for the viewport edge (see the "Viewport edge shift" section of
 * {@link AveTooltip}). Defaults to `"top"`.
 */
type AveTooltipPlacement = "top" | "bottom" | "left" | "right";

/**
 * Props accepted by {@link AveTooltip}.
 *
 * Extends {@link React.HTMLAttributes} for `<div>`, so native container
 * attributes (`id`, `style`, `aria-*`, `data-*`, event handlers, …) are
 * forwarded to the wrapper. The two component-specific props below are
 * consumed to build the class and the bubble and are **not** forwarded.
 *
 * `onMouseEnter` is special-cased: it is destructured and **wrapped** rather
 * than forwarded, so the caller's handler runs in addition to the internal
 * shift recalculation — not instead of it.
 */
type AveTooltipProps = {
    /**
     * Content of the tooltip bubble.
     *
     * - **`string`** — rendered as-is. It is **not** passed through i18next;
     *   pass an already-translated string, or use the `ReactElement` form
     *   below to get `AveText`'s translation for free.
     * - **`ReactElement<AveTextProps>`** — typically `<AveText tKey="…" />`,
     *   so the tooltip text participates in the normal translation / theming
     *   pipeline. The type is narrowed to `AveText` specifically (not any
     *   element) to keep the bubble's styling consistent; if you need richer
     *   markup, extend the prop type rather than passing arbitrary elements.
     *
     * **Dynamic width caveat**: the viewport-edge shift is recalculated on
     * hover, on mount, on `placement` change, and on window resize — but
     * **not** when `tip` changes. A tooltip whose content width changes while
     * it is on screen (e.g. a filename that updates) keeps the shift computed
     * from the previous content until the next hover.
     */
    tip: string | React.ReactElement<AveTextProps>;

    /**
     * Side of the trigger on which the bubble appears.
     *
     * Maps to `ave-tooltip__placement--<placement>`. Changing it re-runs the
     * horizontal shift calculation, because the bubble's final geometry
     * differs per placement.
     *
     * There is still **no vertical collision handling** — see the "Viewport
     * edge shift" section of {@link AveTooltip} for exactly what is and is not
     * corrected. Defaults to `"top"`.
     *
     * @default "top"
     */
    placement?: AveTooltipPlacement;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * Minimum gap, in pixels, kept between the bubble and the left/right viewport
 * edges.
 *
 * Also used as the distance the bubble is pushed back by when it overflows —
 * the shift is computed so the near edge sits exactly this far from the
 * viewport, rather than the bubble being clipped at the boundary. A small
 * non-zero value is intentional: a bubble flush against the edge looks
 * clipped even when it technically is not.
 */
const VIEWPORT_EDGE_PADDING = 8;

/**
 * Wrapper that shows a text bubble on hover / focus of its content, with a
 * horizontal viewport-edge correction.
 *
 * Renders a single `<div>` containing its `children` (the trigger) followed
 * by a `<p>` bubble holding {@link AveTooltipProps.tip}. Visibility is
 * controlled by CSS: the bubble is hidden by default and shown when the
 * wrapper is hovered (and, if the stylesheet includes it, focus-within).
 *
 * ## Why a wrapping component
 *
 * The trigger is passed as `children`, not as a separate prop, so the trigger
 * keeps its own element, events, and refs untouched — `AveTooltip` adds no
 * listeners to the trigger, clones no elements, and does not interfere with
 * the trigger's behavior.
 *
 * ## Positioning
 *
 * {@link AveTooltipProps.placement} selects a CSS modifier; the base
 * coordinates come from `ave-tooltip.scss` (typically `position: absolute`
 * relative to the wrapper). On top of that, the component applies a
 * **horizontal-only** correction so the bubble stays inside the viewport —
 * see the next section for the exact scope.
 *
 * ## Viewport edge shift
 *
 * When the bubble would extend past the left or right edge of the viewport in
 * its **final hover state**, the component computes a horizontal correction
 * and writes it to the `--tooltip-shift-x` custom property on the bubble
 * element (positive = push right, negative = push left). The stylesheet is
 * expected to consume that variable in the bubble's `transform`, so the shift
 * composes with any existing translate instead of overwriting it.
 *
 * What is corrected and what is not:
 *
 * | Direction | Handled |
 * |-----------|---------|
 * | Horizontal (left / right edge) | ✅ shifted into view |
 * | Vertical (top / bottom edge) | ❌ no flipping, no shifting |
 *
 * A `placement="top"` tooltip near the top of the screen will still render
 * above its trigger and may be clipped. Vertical overflow is intentionally
 * out of scope: correcting it correctly requires either flipping to the
 * opposite placement (which needs arrow-direction coordination with the CSS)
 * or a second shift variable, and neither is implemented. If a placement is
 * wrong for a given layout, choose a different one.
 *
 * ### Why the *final* position, not the current one
 *
 * The bubble transitions into place: in the initial (hidden) state its
 * `margin` places it `--tooltip-distance` away from the wrapper, and on hover
 * that margin animates to `0`. So the visible, steady-state position is
 * **not** the position the element occupies while hidden. Computing the shift
 * from the bubble's current `getBoundingClientRect()` would therefore measure
 * the pre-transition geometry and produce a correction that is off by
 * `--tooltip-distance` for `left` / `right` placements.
 *
 * Instead, the shift is derived geometrically from the **wrapper's** rect (a
 * stable reference that does not move on hover), the bubble's measured width,
 * and `--tooltip-distance`. See {@link updateShift} for the per-placement
 * formulas.
 *
 * ### When it recalculates
 *
 * - on `mouseenter` (before the reveal transition starts, so the shift is
 *   already in place when the bubble becomes visible),
 * - on mount,
 * - when `placement` changes,
 * - when the window is resized.
 *
 * It does **not** recalculate on scroll or on `tip` content change — see the
 * respective caveats on {@link AveTooltipProps.tip} and in
 * {@link updateShift}.
 *
 * ## Native attributes
 *
 * `className`, `children`, `onMouseEnter`, and `onMouseLeave` are destructured
 * explicitly, so they do not leak into `...props`:
 *
 * - `className` is merged into the computed BEM classes (caller classes are
 *   **appended**, not overwritten),
 * - `children` is rendered as the trigger, so the spread cannot duplicate it,
 * - `onMouseEnter` is **wrapped**: the internal shift recalculation runs, then
 *   the caller's handler is invoked. Passing `onMouseEnter` does not disable
 *   the shift logic.
 * - `onMouseLeave` is passed straight through, unwrapped.
 *
 * All other native attributes (`aria-*`, `data-*`, `id`, `style`, handlers,
 * …) are spread onto the wrapper `<div>`.
 *
 * ## Accessibility note
 *
 * The component does not add `aria-describedby` or `role="tooltip"` — the
 * bubble is purely visual. A screen reader will read the trigger's own text
 * but not the tooltip content. If the tooltip conveys information not
 * otherwise available, surface it through the trigger's `aria-label` /
 * `title` or add the ARIA wiring at the call site.
 *
 * @param tip - Bubble content. See {@link AveTooltipProps.tip}.
 * @param placement - Side of the trigger on which the bubble appears.
 *   Defaults to `"top"`.
 * @param className - Extra classes appended to the BEM classes.
 * @param children - The trigger element. Rendered as-is.
 * @param onMouseEnter
 * @param onMouseLeave
 * @param props - Remaining native `<div>` attributes. See
 *   {@link AveTooltipProps}.
 * @returns The wrapper `<div>` with the trigger and the bubble.
 *
 * @example
 * ```tsx
 * // Translated tooltip via AveText (preferred):
 * <AveTooltip tip={<AveText tKey="window-control.close" />}>
 *     <AveIcon name="close" />
 * </AveTooltip>
 * ```
 *
 * @example
 * ```tsx
 * // Literal string, no translation — useful for dynamic content:
 * <AveTooltip tip={fileName} placement="bottom">
 *     <AveIcon name="file" />
 * </AveTooltip>
 * ```
 *
 * @example
 * ```tsx
 * // Caller handler runs in addition to the internal shift logic:
 * <AveTooltip tip="Reload" onMouseEnter={() => prefetch()}>
 *     <AveButton icon={<AveIcon name="refresh" />} />
 * </AveTooltip>
 * ```
 */
function AveTooltip(
    {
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
     * Computes the bubble's **final hover-state** horizontal position and, if
     * it would overflow the viewport, writes the correction into
     * `--tooltip-shift-x` on the bubble element.
     *
     * ## Why the final state, not the current rect
     *
     * The bubble transitions its `margin` to `0` on hover, moving horizontally
     * by `--tooltip-distance` for `left` / `right` placements. Reading the
     * bubble's own rect before hover therefore measures the wrong position.
     * Instead, the final left edge is derived from the **wrapper's** rect,
     * which is stable, plus the bubble's width and `--tooltip-distance`:
     *
     * - `left`  — bubble sits to the left of the wrapper:
     *   `wrapperRect.left - distance - tipWidth`
     * - `right` — bubble sits to the right of the wrapper:
     *   `wrapperRect.right + distance`
     * - `top` / `bottom` — bubble is horizontally centred on the wrapper:
     *   `wrapperRect.left + wrapperRect.width / 2 - tipWidth / 2`
     *
     * If the resulting left edge is closer than
     * {@link VIEWPORT_EDGE_PADDING} to the viewport's left edge, a positive
     * shift is applied; if the right edge exceeds the viewport minus the
     * padding, a negative shift is applied. Only one direction can be violated
     * for any realistic tooltip width, so the two checks are `if` / `else if`
     * rather than additive.
     *
     * ## Measurement assumptions
     *
     * `text.offsetWidth` is used for the bubble width, which requires the
     * bubble to be **laid out** while hidden — i.e. the stylesheet must hide
     * it with `visibility` / `opacity`, not `display: none`. Under
     * `display: none` the width reads `0` and the shift silently degrades to
     * centring-only (no correction). This is a real dependency on the SCSS,
     * not enforced in code.
     *
     * ## Not recalculated on
     *
     * - **scroll** — if the wrapper moves due to scrolling, the stored shift
     *   becomes stale until the next hover. For a tooltip on a fixed header
     *   this never matters; for one inside a scrolling list it can.
     * - **tip content change** — the width used above is captured at
     *   calculation time, so a bubble whose text updates while visible keeps
     *   the old correction.
     *
     * Both are acceptable for the current usage (short-lived hover bubbles)
     * and would require a `ResizeObserver` / scroll listener to fix properly.
     *
     * ## Idempotent
     *
     * Safe to call repeatedly: it only ever sets the variable to a computed
     * value, never accumulates. Calls with no overflow set it to `"0px"`.
     */
    const updateShift = useCallback(() => {
        const wrapper = wrapperRef.current;
        const text = textRef.current;
        if (!wrapper || !text) return;

        const wrapperRect = wrapper.getBoundingClientRect();
        const tipWidth = text.offsetWidth;
        const viewportWidth = document.documentElement.clientWidth;

        // Resolve `--tooltip-distance` in px for the current element, so a
        // theme / density override is honored. Falls back to `0` via
        // `cssLengthToPx` if the variable is missing, which degrades to
        // "bubble flush against the wrapper" rather than throwing.
        const distance = cssLengthToPx(
            getCssVar("--tooltip-distance", wrapper),
            wrapper
        );

        // Final left edge per placement — see the "Why the final state"
        // section above. For top/bottom this is a centring calculation, not
        // an offset from an edge.
        let tipLeft: number;
        switch (placement) {
            case "left":
                tipLeft = wrapperRect.left - distance - tipWidth;
                break;
            case "right":
                tipLeft = wrapperRect.right + distance;
                break;
            default:
                // top / bottom: horizontally centred on the wrapper.
                tipLeft = wrapperRect.left + wrapperRect.width / 2 - tipWidth / 2;
                break;
        }

        const tipRight = tipLeft + tipWidth;
        let shift = 0;

        // Left overflow takes priority: if the bubble is wide enough to
        // violate both edges (narrow viewport, long tip), pushing it right
        // keeps the near (left) edge readable, which is the conventional
        // choice. The `else if` makes that precedence explicit.
        if (tipLeft < VIEWPORT_EDGE_PADDING) {
            shift = VIEWPORT_EDGE_PADDING - tipLeft;
        } else if (tipRight > viewportWidth - VIEWPORT_EDGE_PADDING) {
            shift = viewportWidth - VIEWPORT_EDGE_PADDING - tipRight;
        }

        // CSS variable, not an inline `transform`: the stylesheet composes it
        // with the placement's own translate, so this correction does not
        // clobber the bubble's base positioning.
        text.style.setProperty("--tooltip-shift-x", `${ shift }px`);
    }, [ placement ]);

    /**
     * Recomputes the shift on hover, then forwards the event to the caller's
     * `onMouseEnter` if one was supplied.
     *
     * Order matters: the shift must be written **before** the reveal
     * transition starts, so the bubble animates into the corrected position
     * rather than jumping after it appears. The caller's handler runs after,
     * so it observes the already-updated DOM if it needs to.
     */
    const handleMouseEnter = (event: React.MouseEvent<HTMLDivElement>) => {
        updateShift();
        onMouseEnter?.(event);
    }

    // Recompute on mount and whenever `placement` changes: the final geometry
    // differs per placement, and the wrapper may have moved since mount.
    // Runs while hidden — that is fine, the variable is simply ready for the
    // first hover. `updateShift` is a `useCallback` on `placement`, so this
    // effect re-runs exactly when the geometry basis changes.
    useEffect(() => {
        updateShift()
    }, [ updateShift ]);

    // Recompute on viewport resize: a tooltip that was inside the edges at
    // one width may overflow after the window shrinks, and vice versa. The
    // listener is registered for the component's lifetime and removed on
    // unmount; the handler itself only writes a CSS variable, so it is cheap
    // even if a resize fires continuously.
    useEffect(() => {
        const handleResize = () => updateShift();

        window.addEventListener("resize", handleResize);

        return () => window.removeEventListener("resize", handleResize);
    }, [ updateShift ]);

    return (
        <div
            className={ combinedClassName(
                "ave-tooltip",
                `ave-tooltip__placement--${ placement }`,
                className
            ) }
            ref={ wrapperRef }
            onMouseEnter={ handleMouseEnter }
            onMouseLeave={ onMouseLeave }
            { ...props }
        >
            { children }
            <p ref={ textRef } className={ "ave-tooltip__text" }>{ tip }</p>
        </div>
    );
}

export default AveTooltip;