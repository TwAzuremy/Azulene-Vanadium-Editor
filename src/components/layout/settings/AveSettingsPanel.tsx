import "./ave-settings-panel.scss";
import {
    Children,
    isValidElement,
    type HTMLAttributes,
    type ReactElement,
    type ReactNode,
} from "react";
import { combinedClassName } from "@lib/dom/className.ts";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import type { AveTextProps } from "@ui/text/AveText.tsx";

/**
 * Props of {@link AveSettingsPanel}. Native `<div>` attributes are forwarded to
 * the root element; `className` is **merged** with `ave-settings-panel` rather
 * than replacing it.
 */
export type AveSettingsPanelProps = {
    /**
     * Panel title, rendered as an `<h3>` above the options.
     *
     * Named `heading` rather than `title` so it does not collide with the native
     * `title` tooltip attribute that the root `<div>` already accepts.
     */
    heading: ReactElement<AveTextProps>;
} & HTMLAttributes<HTMLDivElement>;

/**
 * Development-only guard for the children contract.
 *
 * JSX cannot express "this component only" in a prop type — `ReactNode` is
 * widened at the call site — so the invariant is checked at runtime instead.
 */
function assertOptionChildren(children: ReactNode): void {
    if (!import.meta.env.DEV) return;

    Children.forEach(children, (child) => {
        // Conditionals (`cond ? <Option /> : null` and `cond && <Option />`)
        // produce these, and JSX may keep whitespace between elements.
        if (child === null || child === void 0 || typeof child === "boolean") return;
        if (typeof child === "string" && child.trim() === "") return;
        if (isValidElement(child) && child.type === AveSettingsOption) return;

        throw new Error(
            "<AveSettingsPanel> only accepts <AveSettingsOption> children; " +
                "the options container is laid out for that row.",
        );
    });
}

/**
 * A titled group of settings options.
 *
 * The panel only labels its children and groups them for spacing; the title row
 * and options container styles live in `ave-settings-panel.scss`. Use one panel
 * per logical group (for example "Language") so a settings tab stays scannable
 * as it grows.
 *
 * Children must be {@link AveSettingsOption} elements: the options area assumes
 * that row's two-column layout. The development build throws on anything else
 * rather than rendering a silently broken panel.
 *
 * The title is an `<h3>`, one level below the dialog title in
 * {@link AveSettings}.
 */
function AveSettingsPanel({ heading, children, className, ...props }: AveSettingsPanelProps) {
    assertOptionChildren(children);

    return (
        <div className={combinedClassName("ave-settings-panel", className)} {...props}>
            <h3 className={"ave-settings-panel__title"}>{heading}</h3>
            <div className={"ave-settings-panel__options"}>{children}</div>
        </div>
    );
}

export default AveSettingsPanel;
