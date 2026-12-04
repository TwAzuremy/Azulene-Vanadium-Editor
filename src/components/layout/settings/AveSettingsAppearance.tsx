import AveText from "@ui/text/AveText.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveSettingsResetPanel from "@layout/settings/AveSettingsResetPanel.tsx";
import AveSegmented from "@ui/segmented/AveSegmented.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { applyTheme, resolveTheme } from "@/features/theme/theme.ts";
import { saveConfig } from "@/features/settings/configSettings.ts";

/**
 * The "Appearance" settings tab.
 *
 * Three modes are offered on top of two stored flags: `follow_system_theme`
 * wins when on, otherwise `is_dark` remembers the last explicit choice. Keeping
 * the boolean pair instead of a new enum means an existing `config.json` stays
 * valid and the sidebar toggle keeps working unchanged.
 */
function AveSettingsAppearance() {
    const config = useConfigStore((state) => state.config);

    const mode =
        config?.follow_system_theme === true ? "auto" : config?.is_dark === true ? "dark" : "light";

    async function changeMode(value: string): Promise<void> {
        if (value === mode) return;

        if (value === "auto") {
            if (!(await saveConfig({ follow_system_theme: true }))) return;
            applyTheme(resolveTheme(useConfigStore.getState().config));
            return;
        }

        if (value !== "light" && value !== "dark") return;

        const dark = value === "dark";
        if (!(await saveConfig({ follow_system_theme: false, is_dark: dark }))) return;
        applyTheme(dark);
    }

    return (
        <div className={"ave-settings__appearance"}>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.appearance.theme"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.appearance.theme.mode"} />}
                    subheading={<AveText tKey={"ave.settings.appearance.theme.mode.description"} />}
                    control={
                        <AveSegmented value={mode} onChange={changeMode}>
                            <AveSegmented.item value={"light"}>
                                <AveText tKey={"ave.settings.appearance.theme.light"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"dark"}>
                                <AveText tKey={"ave.settings.appearance.theme.dark"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"auto"}>
                                <AveText tKey={"ave.settings.appearance.theme.system"} />
                            </AveSegmented.item>
                        </AveSegmented>
                    }
                />
            </AveSettingsPanel>
            <AveSettingsResetPanel
                section={"appearance"}
                descriptionKey={"ave.settings.appearance.reset.current-description"}
            />
        </div>
    );
}

export default AveSettingsAppearance;
