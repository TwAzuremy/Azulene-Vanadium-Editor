import "./ave-context-menu-item.scss";
import React, { forwardRef } from "react";
import { AveTextProps } from "@ui/text/AveText.tsx";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { useContextMenuLevel } from "./contextMenuLevel.ts";

/**
 * Props of {@link AveContextMenuItem}. Native `<div>` attributes are forwarded
 * to the root element, and `className` is **merged** with the built-in
 * `ave-context-menu__item` class instead of replacing it.
 *
 * The row is presentational: it opens nothing by itself. `hovered` and
 * `disabled` are driven by the caller — {@link AveContextSubMenu} is exactly
 * this row plus a hover-driven dropdown.
 */
export type AveContextMenuItemProps = {
    /** Leading glyph, laid out in a fixed slot so rows line up with and without one. */
    icon?: React.ReactNode;
    /** Label; expects an `<AveText>` so the row can flex and style it. */
    text: React.ReactElement<AveTextProps>;
    /** Rendered at the end of the row, after the text (a submenu's chevron). */
    trailing?: React.ReactNode;
    /** Keeps the highlighted look without the pointer, for rows that own a dropdown. */
    hovered?: boolean;
    /** Greys the row out and swallows its `onClick`. */
    disabled?: boolean;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * One row of a context menu: an optional icon, the label and optional trailing
 * content.
 *
 * Hovering a row also tells its level that the pointer moved here, which closes
 * the sibling submenu that was open. A row that is `hovered` *is* that submenu,
 * so it must not close itself.
 */
const AveContextMenuItem = forwardRef<HTMLDivElement, AveContextMenuItemProps>(
    (
        {
            icon,
            text,
            trailing,
            hovered = false,
            disabled = false,
            className,
            onMouseEnter,
            onClick,
            children,
            ...props
        },
        ref,
    ) => {
        const level = useContextMenuLevel();

        return (
            <div
                {...props}
                ref={ref}
                className={combinedClassName("ave-context-menu__item", className)}
                data-hover={hovered || undefined}
                data-disabled={disabled || undefined}
                onMouseEnter={(event) => {
                    if (!hovered) level?.close();
                    onMouseEnter?.(event);
                }}
                onClick={(event) => {
                    if (disabled) return;
                    onClick?.(event);
                }}
            >
                <span className="ave-context-menu__item-icon">{icon}</span>
                {text}
                {trailing}
                {children}
            </div>
        );
    },
);

export default AveContextMenuItem;
