import "./ave-icon-toggle-button.scss";
import { ComponentSize } from "@type/components/component.type";
import { AveButtonVariant } from "@ui/button/AveButton.tsx";
import React, { forwardRef, memo, useEffect, useState } from "react";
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

    /** Requested checked state: seeded into local state, re-synced whenever it changes. */
    isActive?: boolean;

    /** Applied to the nested `<input>` only; the SCSS keys the disabled styling off it. */
    disabled?: boolean;

    /** Emitted as `data-animate="on" | "off"` on the outer `<label>`, not the `<input>`. */
    clickAnimate?: "on" | "off";

    /** Called before the local state updates, so a rejecting parent sees the attempted value. */
    onChecked?: (checked: boolean) => void;
} & React.HTMLAttributes<HTMLLabelElement>;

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
 * Controlled/uncontrolled: the local state starts from `isActive` and re-syncs whenever it
 * changes. A parent that rejects a toggle by leaving `isActive` alone leaves the local state
 * ahead of the prop until the prop actually changes.
 *
 * `memo` wraps `forwardRef` — inverting them would drop the ref; memoizing pays off in
 * re-rendering icon rows with stable props.
 */
const AveIconToggleButton = memo(
    forwardRef<HTMLLabelElement, AveIconToggleButtonProps>(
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
            // Local mirror of `isActive`: seeded from the prop, re-synced by the effect below.
            const [isChecked, setIsChecked] = useState(isActive);

            function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
                const checked = e.currentTarget.checked;

                // Notify the parent first (it may reject), then commit locally — the
                // local write is what makes uncontrolled usage work.
                onChecked?.(checked);
                setIsChecked(checked);
            }

            // Prop → state sync; runs on mount too.
            useEffect(() => {
                setIsChecked(isActive);
            }, [isActive]);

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
                        checked={isChecked}
                        onChange={handleChange}
                        disabled={disabled}
                    />
                    {icon}
                    {activeIcon}
                </label>
            );
        },
    ),
);

export default AveIconToggleButton;
