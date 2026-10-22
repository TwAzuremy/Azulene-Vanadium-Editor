import "./ave-button.scss";
import React, { ForwardedRef, forwardRef } from "react";
import { ComponentSize } from "@/types/components/component.type";
import { combinedClassName } from "@features/element/idProcessing.ts";

type AveButtonVariant = 'primary' | 'transparent';

/**
 * Properties that AveButton component accepts.
 */
type AveButtonProps = {
    /**
     * Defines the size of the button.
     * - 'small': Smaller button size.
     * - 'medium': Default medium size.
     * - 'large': Larger button size.
     */
    size?: ComponentSize;

    /**
     * Defines the variant of the button.
     * - 'primary': The primary style variant for most important actions.
     * - 'transparent': A transparent button style.
     */
    variant?: AveButtonVariant;

    /**
     * An optional icon to display in the button.
     * It can be any valid React component element representing an icon.
     */
    icon?: React.ReactElement;

    /**
     * Position of the icon relative to the text.
     * - 'left': Displays the icon to the left of the text.
     * - 'right': Displays the icon to the right of the text.
     */
    iconPosition?: 'left' | 'right';

    /**
     * Optional text element to be rendered inside the button.
     * This can be any valid React component that renders text.
     */
    text?: React.ReactElement;

    /**
     * Determines if the button should be disabled.
     * A disabled button will not trigger any actions when clicked.
     */
    disabled?: boolean;

    /**
     * A forwarded ref to the button element, allowing the parent component to directly access the DOM element.
     * Useful for manipulating the button element, such as focusing or measuring its size.
     */
    ref?: ForwardedRef<HTMLButtonElement>
} & React.HTMLAttributes<HTMLButtonElement>;

const AveButton: React.FC<AveButtonProps> = forwardRef<HTMLButtonElement, AveButtonProps>((
    {
        size = "medium",
        variant = "transparent",
        icon,
        iconPosition = 'left',
        text,
        disabled,
        className,
        onClick,
        ...props
    }
    , ref) => {
    function render(): React.ReactElement | undefined {
        if (!text) return icon;
        if (!icon) return text;

        return (
            <>
                { iconPosition === 'left' ? icon : text }
                { iconPosition === 'left' ? text : icon }
            </>
        )
    }

    return (
        <button
            className={ combinedClassName(
                "ave-button",
                `ave-button__size--${ size }`,
                `ave-button__variant--${ variant }`,
                className) }
            ref={ ref }
            onClick={ onClick }
            disabled={ disabled }
            { ...props }
        >
            { render() }
        </button>
    );
});

export default AveButton;