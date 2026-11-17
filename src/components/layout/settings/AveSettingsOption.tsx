import type { HTMLAttributes, ReactElement } from "react";
import { combinedClassName } from "@lib/dom/className.ts";
import type { AveTextProps } from "@ui/text/AveText.tsx";

/**
 * Props of {@link AveSettingsOption}. Native `<div>` attributes are forwarded to
 * the root element; `className` is **merged** with `ave-settings-option` rather
 * than replacing it.
 */
export type AveSettingsOptionProps = {
    /**
     * Option label, rendered as an `<h4>`.
     *
     * Named `heading` rather than `title` so it does not collide with the native
     * `title` tooltip attribute that the root `<div>` already accepts.
     */
    heading: ReactElement<AveTextProps>;

    /** Optional explanation, rendered as an `<h5>` below the label. */
    subheading?: ReactElement<AveTextProps>;

    /** Interactive control shown on the right (switch, select, input, …). */
    control: ReactElement;

    /**
     * Whether to render `children` below the row; defaults to `false`.
     *
     * The extra area is static: the option owns no state, so showing or hiding
     * it is the caller's decision.
     */
    expanded?: boolean;
} & HTMLAttributes<HTMLDivElement>;

/**
 * One labelled setting: a label, an optional description and a control, plus an
 * optional area below for related content.
 *
 * The row is a two-column grid (text left, control right) so labels line up
 * across options; the grid areas are declared in `ave-settings-panel.scss`.
 * The option renders its parts as given and keeps no state.
 */
function AveSettingsOption({
    heading,
    subheading,
    control,
    expanded = false,
    children,
    className,
    ...props
}: AveSettingsOptionProps) {
    return (
        <div className={combinedClassName("ave-settings-option", className)} {...props}>
            <div className={"ave-settings-option__main"}>
                <h4 className={"ave-settings-option__title"}>{heading}</h4>
                {subheading ? (
                    <h5 className={"ave-settings-option__subtitle"}>{subheading}</h5>
                ) : null}
                <div className={"ave-settings-option__control"}>{control}</div>
            </div>
            {expanded ? <div className={"ave-settings-option__details"}>{children}</div> : null}
        </div>
    );
}

export default AveSettingsOption;
