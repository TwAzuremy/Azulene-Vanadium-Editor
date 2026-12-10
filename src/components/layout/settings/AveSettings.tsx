import "./ave-settings.scss";
import React from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveSettingsTabBar from "@/components/common/settings-tab/AveSettingsTabBar.tsx";
import AveSettingsTabContent from "@/components/common/settings-tab/AveSettingsTabContent.tsx";
import { SETTINGS_TABS } from "@layout/settings/settingsTabs.ts";
import { useSettingsStore } from "@/stores/settings.ts";
import { useEntered } from "@lib/dom/motion.ts";

/**
 * Props of {@link AveSettings}. Native `<div>` attributes are forwarded to the
 * root element; `className` is **merged** with `ave-settings` rather than
 * replacing it.
 */
export type AveSettingsProps = {
    /**
     * Closes the dialog. The caller is the dialog facade, which resolves any
     * pending `showModal` promise with whatever it receives.
     */
    close: () => void;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * Settings dialog shell: a header with the title and the close button, the tab
 * bar floating over that header, and the panel area below it.
 *
 * The active tab lives in {@link useSettingsStore} rather than in local state:
 * the dialog is unmounted between openings and the store outlives it, so
 * reopening returns to the last viewed section instead of resetting to the
 * default one.
 */
function AveSettings({ close }: AveSettingsProps) {
    const activeTab = useSettingsStore((state) => state.activeTab);
    const setActiveTab = useSettingsStore((state) => state.setActiveTab);

    // The page starts above the header and slides down once the first frame has
    // painted; the dialog host drives the reverse when it closes.
    const entered = useEntered();

    return (
        <div className={"ave-settings"} data-entered={entered}>
            <header className={"ave-settings__header"}>
                <h2 className={"ave-settings__title"}>
                    <AveIcon name={"settings"} />
                    <AveText tKey={"ave.settings.dialog.title"} canSelect={false} />
                </h2>
                <div className={"ave-flex-blank"}></div>
                <AveButton
                    className={"ave-settings__close"}
                    icon={<AveIcon name={"close"} />}
                    clickAnimate={"off"}
                    // Call through, do not hand `close` to the button itself:
                    // the handler would receive the click event, which becomes
                    // the dialog result and is then stringified by the debug
                    // logger while it resolves the caller's promise.
                    onClick={() => close()}
                />
                {/* Inside the header: the bar is absolutely positioned against it. */}
                <AveSettingsTabBar
                    tabs={SETTINGS_TABS}
                    activeId={activeTab}
                    onSelect={setActiveTab}
                />
            </header>
            <AveSettingsTabContent tabs={SETTINGS_TABS} activeId={activeTab} />
        </div>
    );
}

export default AveSettings;
