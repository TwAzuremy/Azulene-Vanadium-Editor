import "./ave-divider.scss";
import React, { ReactElement } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";

/**
 * `"horizontal"` (default) matches native `<hr>`; `"vertical"` is pure CSS —
 * `<hr>` has no orientation attribute, so the element takes its height from its
 * container (e.g. a flex row) and works as a toolbar group separator.
 *
 * Maps to the BEM modifier `ave-divider__direction--<direction>`.
 */
type AveDividerDirection = "horizontal" | "vertical";

/**
 * Visual weight. The appearance (color, opacity, thickness) is owned by
 * `.ave-divider__contrast--*` in `ave-divider.scss`; this type only selects the
 * modifier.
 */
type AveDividerContrast = "default" | "strong";

/**
 * Props of {@link AveDivider}. Native `<hr>` attributes are forwarded;
 * `direction` and `contrast` are consumed to build modifier classes.
 */
type AveDividerProps = {
    direction?: AveDividerDirection;
    contrast?: AveDividerContrast;
} & React.HTMLAttributes<HTMLHRElement>;

/**
 * Themed horizontal or vertical separator, rendered as a native `<hr>`.
 *
 * The native element carries the thematic-break role that assistive technology
 * announces; a styled `<div>` would look identical but be invisible to screen
 * readers.
 *
 * All visual styling lives in `ave-divider.scss` behind the BEM modifiers
 * (`ave-divider`, `ave-divider__direction--*`, `ave-divider__contrast--*`), with
 * no inline styles, so one theme rule restyles every divider.
 *
 * `className` is **merged** after the modifiers — it adds to the built-in
 * styling rather than replacing it.
 */
function AveDivider({
    className,
    direction = "horizontal",
    contrast = "default",
    ...props
}: AveDividerProps): ReactElement<AveDividerProps> {
    return (
        <hr
            className={combinedClassName(
                "ave-divider",
                `ave-divider__direction--${direction}`,
                `ave-divider__contrast--${contrast}`,
                className,
            )}
            {...props}
        />
    );
}

export default AveDivider;
