import "./ave-divider.scss";
import React, { ReactElement } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";

/**
 * Orientation of the separator.
 *
 * - `"horizontal"` (default): a full-width horizontal line. This matches the
 *   native rendering of `<hr>`, so no extra CSS is required for the default.
 * - `"vertical"`: a vertical line whose height is taken from its container.
 *   `<hr>` has no built-in orientation attribute, so this is implemented
 *   purely in CSS — the element's intrinsic size follows its parent (e.g. a
 *   flex row), which makes it usable as a group separator in a toolbar.
 *
 * Maps to the BEM modifier `ave-divider__direction--<direction>`.
 */
type AveDividerDirection = "horizontal" | "vertical";

/**
 * Visual weight of the separator.
 *
 * - `"default"` (default): subtle line, intended for section separators.
 * - `"strong"`: heavier line, for emphasized grouping.
 *
 * The concrete appearance (color, opacity, thickness) is owned by
 * `.ave-divider__contrast--*` in `ave-divider.scss`; this type only selects
 * the modifier. Maps to `ave-divider__contrast--<contrast>`.
 */
type AveDividerContrast = "default" | "strong";

/**
 * Props accepted by {@link AveDivider}.
 *
 * Extends {@link React.HTMLAttributes} for `<hr>`, so every native attribute
 * (`id`, `style`, `aria-*`, `data-*`, event handlers, …) is forwarded to the
 * underlying element. The two component-specific props below are consumed to
 * build modifier classes and are **not** forwarded to the DOM.
 *
 * @property direction - See {@link AveDividerDirection}. Defaults to
 *   `"horizontal"`.
 * @property contrast - See {@link AveDividerContrast}. Defaults to
 *   `"default"`.
 */
type AveDividerProps = {
    direction?: AveDividerDirection;
    contrast?: AveDividerContrast;
} & React.HTMLAttributes<HTMLHRElement>;

/**
 * Themed horizontal or vertical separator, rendered as a native `<hr>`.
 *
 * ## Why `<hr>` and not `<div>`
 *
 * `<hr>` carries the semantic role of a **thematic break**, which assistive
 * technology announces as a separator. A `<div>` with a border would look
 * identical but be invisible to screen readers. Keeping the native element
 * also means the browser's default spacing rules apply without extra CSS,
 * and the horizontal case needs no layout work at all.
 *
 * ## Styling
 *
 * All visual styling comes from `ave-divider.scss`, targeted via BEM modifier
 * classes:
 *
 * - base: `ave-divider`
 * - direction: `ave-divider__direction--horizontal` / `--vertical`
 * - contrast: `ave-divider__contrast--default` / `--strong`
 *
 * The component deliberately applies no inline styles and no default `style`
 * — every visual aspect (color, thickness, margin) lives in the stylesheet,
 * so a theme can restyle every divider in one place.
 *
 * ## Vertical direction
 *
 * `<hr>` has no orientation attribute; the vertical direction is entirely a
 * CSS concern. In practice the element is sized by its parent (e.g. a flex
 * row gives it the row's height), so no JS layout code is involved.
 *
 * ## Native attributes
 *
 * Everything not consumed by the component (`aria-*`, `data-*`, `id`,
 * `style`, event handlers, …) is spread onto the `<hr>`, so the component can
 * be used as a drop-in replacement for the plain element.
 *
 * @param direction - See {@link AveDividerDirection}. Defaults to `"horizontal"`.
 * @param contrast - See {@link AveDividerContrast}. Defaults to `"default"`.
 * @param props - See {@link AveDividerProps}.
 * @returns The rendered `<hr>` element.
 *
 * @remarks
 * **`className` is not merged.** `className` is not destructured from
 * `props`, so it flows through `...props` (spread **after** the computed
 * `className`). A caller-supplied `className` therefore **overwrites** the
 * BEM classes built here instead of appending to them — passing `className`
 * will strip the built-in styling. If extra classes are needed, prefer
 * wrapping the divider or styling through a parent selector.
 *
 * @example
 * ```tsx
 * // Default horizontal, default contrast:
 * <AveDivider />
 * ```
 *
 * @example
 * ```tsx
 * // Emphasised vertical separator between toolbar groups:
 * <AveDivider direction="vertical" contrast="strong" />
 * ```
 *
 * @example
 * ```tsx
 * // Native attributes pass straight through:
 * <AveDivider aria-label="Section break" data-testid="divider" />
 * ```
 */
function AveDivider(
    {
        direction = "horizontal",
        contrast = "default",
        ...props
    }: AveDividerProps): ReactElement<AveDividerProps> {
    return (
        <hr
            className={ combinedClassName(
                "ave-divider",
                `ave-divider__direction--${ direction }`,
                `ave-divider__contrast--${ contrast }`,
            ) }
            { ...props }
        />
    );
}

export default AveDivider;