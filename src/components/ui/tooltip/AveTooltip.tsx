import "./ave-tooltip.scss";
import React from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { AveTextProps } from "@ui/text/AveText.tsx";

/**
 * Where the tooltip bubble is positioned relative to its trigger.
 *
 * Maps to the BEM modifier `ave-tooltip__placement--<placement>`. The
 * positioning itself (offset, arrow direction) is entirely CSS — this
 * component has no JS layout logic. Defaults to `"top"`.
 */
type AveTooltipPlacement = "top" | "bottom" | "left" | "right";

/**
 * Props accepted by {@link AveTooltip}.
 *
 * Extends {@link React.HTMLAttributes} for `<div>`, so native container
 * attributes (`id`, `style`, `aria-*`, `data-*`, event handlers, …) are
 * forwarded to the wrapper. The two component-specific props below are
 * consumed to build the class and the bubble and are **not** forwarded.
 */
type AveTooltipProps = {
    /**
     * Content of the tooltip bubble.
     *
     * - **`string`** — rendered as-is. It is **not** passed through i18next;
     *   pass an already-translated string, or use the `ReactElement` form
     *   below to get `AveText`'s translation for free.
     * - **`ReactElement<AveTextProps>`** — typically `<AveText tKey="…" />`,
     *   so the tooltip text participates in the normal translation /
     *   theming pipeline. The type is narrowed to `AveText` specifically
     *   (not any element) to keep the bubble's styling consistent; if you
     *   need richer markup, extend the prop type rather than passing arbitrary
     *   elements.
     */
    tip: string | React.ReactElement<AveTextProps>;
    /**
     * Side of the trigger on which the bubble appears.
     *
     * Maps to `ave-tooltip__placement--<placement>`. Purely a CSS concern —
     * there is **no viewport-edge flipping**: a tooltip at the top of the
     * screen will still render above its trigger and may be clipped. Choose a
     * placement that fits the layout, or style around it. Defaults to
     * `"top"`.
     *
     * @default "top"
     */
    placement?: AveTooltipPlacement;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * Wrapper that shows a text bubble on hover / focus of its content.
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
 * listeners, clones no elements, and does not interfere with the trigger's
 * behavior. It is purely a CSS hook: one wrapper, one sibling bubble.
 *
 * ## Positioning
 *
 * {@link AveTooltipProps.placement} selects a CSS modifier; the actual
 * coordinates come from `ave-tooltip.scss` (typically `position: absolute`
 * relative to the wrapper). There is **no collision detection** and no
 * auto-flip at viewport edges — see the `placement` prop docs. If you need a
 * tooltip that repositions itself, this component is not that; reach for a
 * positioned portal-based tooltip instead.
 *
 * ## Native attributes
 *
 * `className` and `children` are destructured explicitly, so they do not
 * leak into `...props`:
 * - `className` is merged into the computed BEM classes (caller classes are
 *   appended, not overwritten);
 * - `children` is rendered as the trigger, so the spread cannot duplicate it.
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
 * @param tip
 * @param placement
 * @param className
 * @param children
 * @param props - See {@link AveTooltipProps}.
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
 */
function AveTooltip(
    {
        tip,
        placement = "top",
        className,
        children,
        ...props
    }: AveTooltipProps) {
    return (
        <div
            className={ combinedClassName(
                "ave-tooltip",
                `ave-tooltip__placement--${ placement }`,
                className
            ) }
            { ...props }
        >
            { children }
            <p className={ "ave-tooltip__text" }>{ tip }</p>
        </div>
    );
}

export default AveTooltip;