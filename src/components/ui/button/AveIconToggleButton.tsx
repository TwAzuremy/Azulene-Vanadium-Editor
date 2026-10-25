import "./ave-icon-toggle-button.scss";
import { ComponentSize } from "@type/components/component.type";
import { AveButtonVariant } from "@ui/button/AveButton.tsx";
import React, { ForwardedRef, forwardRef, memo, useEffect, useState } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";

type AveIconToggleButtonProps = {
    size?: ComponentSize;
    variant?: AveButtonVariant;
    icon: React.ReactElement;
    activeIcon: React.ReactElement;
    isActive?: boolean;
    disabled?: boolean;
    onToggle?: (checked: boolean) => void;
    ref?: ForwardedRef<HTMLLabelElement>;
} & React.HTMLAttributes<HTMLLabelElement>;

const AveIconToggleButton =
    memo(forwardRef<HTMLLabelElement, AveIconToggleButtonProps>((
        {
            size = "medium",
            variant = "primary",
            icon,
            activeIcon,
            isActive = false,
            disabled = false,
            onToggle,
            className,
            ...props
        }, ref
    ) => {
        const [ isChecked, setIsChecked ] = useState(isActive);

        function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
            const checked = e.currentTarget.checked;

            onToggle?.(checked);
            setIsChecked(checked);
        }

        useEffect(() => {
            setIsChecked(isActive);
        }, [ isActive ]);

        return (
            <label
                className={ combinedClassName(
                    "ave-icon-toggle-button",
                    `ave-icon-toggle-button__size--${ size }`,
                    `ave-icon-toggle-button__variant--${ variant }`,
                    className
                ) }
                ref={ ref }
                { ...props }
            >
                <input type="checkbox" checked={ isChecked } onChange={ handleChange } disabled={ disabled }/>
                { icon }
                { activeIcon }
            </label>
        )

    }))

export default AveIconToggleButton;