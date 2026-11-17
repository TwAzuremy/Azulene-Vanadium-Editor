import "./ave-switch.scss";
import React, { forwardRef } from "react";
import { ComponentSize } from "@type/components/component.type.ts";
import { combinedClassName } from "@lib/dom/className.ts";

/**
 * Props for {@link AveSwitch}.
 *
 * Native `<input type="checkbox">` attributes are forwarded to the real input
 * except the ones redefined here: `type` (always a checkbox), `size` (visual
 * scale, not the native character width), `checked` / `defaultChecked` (paired
 * with {@link AveSwitchProps.onCheckedChange}) and `onChange` (runs before
 * `onCheckedChange`).
 */
export type AveSwitchProps = {
    /**
     * Visual size of the track. The thumb keeps its inset, so every size stays
     * proportional.
     *
     * @default "medium"
     */
    size?: ComponentSize;

    /**
     * Controlled on/off state. The switch only moves after this prop changes:
     * {@link AveSwitchProps.onCheckedChange} still reports the requested value,
     * so a parent that rejects the change leaves the switch untouched.
     */
    checked?: boolean;

    /** Initial state of an uncontrolled switch; ignored when `checked` is set. */
    defaultChecked?: boolean;

    /**
     * Side of the track the label sits on. The label is `children`; without any
     * the switch renders as a bare track.
     *
     * @default "end"
     */
    labelPosition?: "start" | "end";

    /**
     * Native change handler. Runs before
     * {@link AveSwitchProps.onCheckedChange}, so ordering between the two is
     * predictable.
     */
    onChange?: React.ChangeEventHandler<HTMLInputElement>;

    /**
     * Called with the value the user asked for and the native event.
     *
     * In controlled usage this fires even when the parent does not update
     * `checked`; the switch itself then stays as it was.
     */
    onCheckedChange?: (checked: boolean, event: React.ChangeEvent<HTMLInputElement>) => void;

    /** The label rendered next to the track. */
    children?: React.ReactNode;
} & Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "size" | "checked" | "defaultChecked" | "onChange" | "children"
>;

/**
 * On/off switch built on a native checkbox, so Space toggles it, a wrapping
 * `<label>` makes the whole row clickable and forms submit it like any other
 * checkbox.
 *
 * The input is visually hidden rather than removed from the layout: it stays
 * focusable, and `:focus-visible` paints the ring around the track. The exposed
 * role is `switch`, which assistive technology announces as "on"/"off" instead
 * of "checked"/"unchecked".
 *
 * `...props` is spread last, so undeclared native attributes (`id`, `name`,
 * `value`, `required`, `aria-*`, handlers) reach the `<input>` with
 * plain-HTML semantics.
 */
const AveSwitch = forwardRef<HTMLInputElement, AveSwitchProps>(function AveSwitch(
    {
        size = "medium",
        labelPosition = "end",
        checked,
        defaultChecked,
        disabled,
        className,
        children,
        onChange,
        onCheckedChange,
        ...props
    },
    ref,
) {
    const hasLabel = children !== undefined && children !== null && children !== false;

    function handleChange(event: React.ChangeEvent<HTMLInputElement>): void {
        onChange?.(event);
        onCheckedChange?.(event.target.checked, event);
    }

    return (
        <label
            className={combinedClassName("ave-switch", `ave-switch__size--${size}`, className)}
            data-label-position={labelPosition}
        >
            <input
                {...props}
                className={"ave-switch__input"}
                type={"checkbox"}
                role={"switch"}
                checked={checked}
                defaultChecked={defaultChecked}
                disabled={disabled}
                onChange={handleChange}
                ref={ref}
            />
            <span className={"ave-switch__track"} aria-hidden={"true"} />
            {hasLabel ? <span className={"ave-switch__label"}>{children}</span> : null}
        </label>
    );
});

export default AveSwitch;
