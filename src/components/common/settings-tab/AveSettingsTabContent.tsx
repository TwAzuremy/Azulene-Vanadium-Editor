import "./ave-settings-tab-content.scss";
import React from "react";
import { combinedClassName } from "@lib/dom/className.ts";
import type { AveSettingsTab } from "./AveSettingsTabBar.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";

/**
 * A settings tab together with the component its panel renders.
 *
 * `content` is invisible to {@link AveSettingsTabBar}, which only reads `id`,
 * `icon` and `labelKey`; one list therefore drives both the bar and the panel
 * area, and the two cannot drift out of order or out of sync.
 */
export type AveSettingsTabPanel<TId extends string = string> = AveSettingsTab<TId> & {
    /** Component rendered while this tab is active; it takes no props. */
    content: React.ComponentType;
};

/**
 * Props of {@link AveSettingsTabContent}. Native `<div>` attributes are
 * forwarded to the root element; `className` is **merged** with
 * `ave-settings-tab-content` rather than replacing it.
 */
export type AveSettingsTabContentProps<TId extends string = string> = {
    /** All tabs, including the panels they render; the bar receives the same list. */
    tabs: readonly AveSettingsTabPanel<TId>[];

    /**
     * `id` of the tab whose panel to render. An id that matches no tab renders
     * an empty panel area instead of throwing.
     */
    activeId: TId;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * Panel area of a settings dialog: renders the `content` component of the tab
 * identified by {@link AveSettingsTabContentProps.activeId}.
 *
 * Switching tabs replaces the rendered component type, so the previous panel
 * unmounts (its state and DOM are dropped) rather than staying hidden. Tabs
 * that share one component would keep it mounted; use distinct components when
 * the panels must reset on every switch.
 *
 * The root stays mounted for every tab so the dialog layout — in particular the
 * section's padding and flexible height — does not jump between panels.
 */
function AveSettingsTabContent<TId extends string>({
    tabs,
    activeId,
    className,
    ...props
}: AveSettingsTabContentProps<TId>) {
    const activeTab = tabs.find((tab) => tab.id === activeId);
    const Panel = activeTab?.content;

    return (
        <AveScrollContainer
            className={combinedClassName("ave-settings-tab-content", className)}
            horizontal={false}
            fade={true}
            role={"tabpanel"}
            {...props}
        >
            {Panel === void 0 ? null : <Panel />}
        </AveScrollContainer>
    );
}

export default AveSettingsTabContent;
