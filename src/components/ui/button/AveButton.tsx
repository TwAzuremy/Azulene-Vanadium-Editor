import "./ave-button.scss";
import React, { forwardRef } from "react";
import { ComponentSize } from "@type/components/component.type";
import { combinedClassName } from "@features/element/idProcessing.ts";

/**
 * Visual variants, exported so other button-shaped components can share the set
 * (`AveIconToggleButton` does). A new member needs a matching
 * `ave-button__variant--<variant>` rule in every stylesheet consuming it.
 */
export type AveButtonVariant = "primary" | "transparent";

/** Props for {@link AveButton}; native `<button>` attributes pass through. */
type AveButtonProps = {
    /** Maps to the `ave-button__size--<size>` modifier; defaults to `"medium"`. */
    size?: ComponentSize;

    /** Maps to `ave-button__variant--<variant>`; defaults to `"transparent"`. */
    variant?: AveButtonVariant;

    /** Any element (typically an `<AveIcon />`); the button only positions it. */
    icon?: React.ReactElement;

    /** Ignored unless both `icon` and `text` are set; defaults to `"left"`. */
    iconPosition?: "left" | "right";

    /** A `ReactElement`, so callers can pass styled or translated nodes (e.g. `<AveText />`). */
    text?: React.ReactElement;

    /** Emitted as `data-animate="on" | "off"`; the animation itself lives in `ave-button.scss`. */
    clickAnimate?: "on" | "off";
} & React.ButtonHTMLAttributes<HTMLButtonElement>;

/**
 * Themed `<button>` with optional icon and text, BEM size/variant modifiers, and a
 * CSS-driven click animation.
 *
 * `children` is ignored — pass `text` (`<AveButton text={<span>Save</span>} />`), not
 * `<AveButton>Save</AveButton>`, which renders an empty button.
 *
 * `data-animate` is `'on' | 'off'`, not a boolean: `data-animate="false"` is a truthy
 * string under CSS attribute selectors, so the "off" state would silently animate.
 *
 * `...props` is spread last, so undeclared native attributes (`disabled`, `type`,
 * `aria-*`, handlers) reach the `<button>` with plain-HTML semantics.
 */
const AveButton = forwardRef<HTMLButtonElement, AveButtonProps>(
    (
        {
            size = "medium",
            variant = "transparent",
            icon,
            iconPosition = "left",
            text,
            clickAnimate = "on",
            className,
            onClick,
            ...props
        },
        ref,
    ) => {
        /** Both children in `iconPosition` order, the single one present, or `undefined`. */
        function render(): React.ReactElement | undefined {
            if (!text) return icon;
            if (!icon) return text;

            // Fragment, not a wrapper, so both stay direct flex children of the
            // `<button>` where the SCSS gap applies.
            return (
                <>
                    {iconPosition === "left" ? icon : text}
                    {iconPosition === "left" ? text : icon}
                </>
            );
        }

        return (
            <button
                className={combinedClassName(
                    "ave-button",
                    `ave-button__size--${size}`,
                    `ave-button__variant--${variant}`,
                    className,
                )}
                data-animate={clickAnimate}
                ref={ref}
                onClick={onClick}
                {...props}
            >
                {render()}
            </button>
        );
    },
);

export default AveButton;
