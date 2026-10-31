import "./ave-icon-toggle-button.scss";
import { ComponentSize } from "@type/components/component.type";
import { AveButtonVariant } from "@ui/button/AveButton.tsx";
import React, { forwardRef } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";

/** Props for {@link AveIconToggleButton}; native `<label>` attributes are forwarded. */
type AveIconToggleButtonProps = {
    /** Maps to `ave-icon-toggle-button__size--<size>`; defaults to `"medium"`. */
    size?: ComponentSize;

    /** Shared with {@link AveButton}; maps to `ave-icon-toggle-button__variant--<variant>`. */
    variant?: AveButtonVariant;

    /** Shown while unchecked; always rendered, the stylesheet swaps it via `:checked`. */
    icon: React.ReactElement;

    /** Shown while checked; keep it visually distinct from `icon`, not colour-only. */
    activeIcon: React.ReactElement;

    /** Checked state, fully controlled: the `<input>` reflects this prop and nothing else. */
    isActive?: boolean;

    /** Applied to the nested `<input>` only; the SCSS keys the disabled styling off it. */
    disabled?: boolean;

    /** Emitted as `data-animate="on" | "off"` on the outer `<label>`, not the `<input>`. */
    clickAnimate?: "on" | "off";

    /** Called with the attempted value; the parent must flip `isActive` or nothing changes. */
    onChecked?: (checked: boolean) => void;
} & React.ButtonHTMLAttributes<HTMLLabelElement>;

/**
 * Icon-only toggle: a hidden `<input type="checkbox">` inside a `<label>`, with the icon
 * swap and click animation driven entirely by `ave-icon-toggle-button.scss`.
 *
 * The label is the whole hit target and the checkbox carries the checked state. The SCSS
 * hides the input with `display: none`, so it is neither focusable nor exposed to assistive
 * tech.
 *
 * Both icons are always in the DOM — the stylesheet reveals one through a sibling selector on
 * `input:checked`, so they must stay stable elements and never be conditionally rendered.
 *
 * Fully controlled: `isActive` is the only source of truth. Clicking reports the attempted
 * value through `onChecked`; if the parent leaves `isActive` alone the toggle stays put, so
 * the icon can never drift ahead of the real state. Uncontrolled usage would need a
 * separate `defaultActive`-style prop.
 */
const AveIconToggleButton = forwardRef<HTMLLabelElement, AveIconToggleButtonProps>(
    (
        {
            size = "medium",
            variant = "primary",
            icon,
            activeIcon,
            isActive = false,
            disabled = false,
            clickAnimate = "on",
            onChecked,
            className,
            ...props
        },
        ref,
    ) => {
        function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
            // Report only; the parent owns the state.
            onChecked?.(e.currentTarget.checked);
        }

        return (
            <label
                className={combinedClassName(
                    "ave-icon-toggle-button",
                    `ave-icon-toggle-button__size--${size}`,
                    `ave-icon-toggle-button__variant--${variant}`,
                    className,
                )}
                data-animate={clickAnimate}
                ref={ref}
                {...props}
            >
                <input
                    type="checkbox"
                    checked={isActive}
                    onChange={handleChange}
                    disabled={disabled}
                />
                {icon}
                {activeIcon}
            </label>
        );
    },
);

export default AveIconToggleButton;