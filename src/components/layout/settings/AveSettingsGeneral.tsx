import { useTranslation } from "react-i18next";
import { useState } from "react";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveDropdown, { type AveDropdownOption } from "@ui/dropdown/AveDropdown.tsx";
import { DEFAULT_LANG, isLangCode, SUPPORTED_LANGS } from "@/i18n/langs.ts";
import { switchLang } from "@/i18n/index.ts";
import { useConfigStore } from "@/stores/config.ts";
import { notification } from "@/stores/notification.ts";
import { log } from "@/log/log.ts";
import AveSegmented from "@ui/segmented/AveSegmented.tsx";

/**
 * The "General" settings tab, currently holding the interface language.
 *
 * The dropdown is read-only (a plain list, no search box): it is a picker, and a
 * two-entry list has nothing to filter.
 *
 * A change is persisted before i18n is switched, following the store's
 * persist-then-commit contract (`src/stores/config.ts`): a failed write leaves
 * both the stored value and the UI language untouched, the only combination the
 * next launch agrees with. Switching first would leave this session in a
 * language the saved configuration does not match.
 *
 * Labels come from the language packs (`ave.language.<code>`) instead of being
 * hard-coded here, so adding a language is a pack entry plus a
 * {@link SUPPORTED_LANGS} entry, not a component edit.
 */
function AveSettingsGeneral() {
    const { t } = useTranslation();
    const storedLanguage = useConfigStore((state) => state.config?.language);
    const update = useConfigStore((state) => state.update);

    // Test state for the segmented control below.
    const [view, setView] = useState("grid");

    // Show what i18n actually uses, not the raw stored value: a hand-edited
    // `config.json` may name a pack this build lacks, and the dropdown would
    // otherwise render an empty trigger with no option selected.
    const language =
        storedLanguage !== undefined && isLangCode(storedLanguage) ? storedLanguage : DEFAULT_LANG;

    const options: AveDropdownOption[] = SUPPORTED_LANGS.map((code) => ({
        value: code,
        label: t(`ave.language.${code}`),
    }));

    async function changeLanguage(value: string): Promise<void> {
        if (!isLangCode(value) || value === language) return;

        try {
            await update({ language: value });
        } catch (error) {
            log.error("Failed to persist the interface language:", error);
            notification.error(t("ave.notification.settings.save-failed"));
            return;
        }

        try {
            await switchLang(value);
        } catch (error) {
            // Persisted but not applied: the next launch retries from the
            // stored value, so this costs only the current session.
            log.error("Failed to switch the interface language:", error);
        }
    }

    return (
        <div className={"ave-settings__general"}>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.tab-bar.general.language"} />}>
                <AveSettingsOption
                    heading={
                        <AveText
                            tKey={"ave.settings.tab-bar.general.language.interface-language"}
                        />
                    }
                    control={
                        <AveDropdown
                            options={options}
                            value={language}
                            onChange={changeLanguage}
                            readOnly={true}
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"Control Test"} noTranslate={true} />}>
                <AveSettingsOption
                    heading={
                        <AveText tKey={`Segmented (horizontal): ${view}`} noTranslate={true} />
                    }
                    control={
                        <AveSegmented value={view} onChange={setView}>
                            <AveSegmented.item value={"grid"}>{"Grid"}</AveSegmented.item>
                            <AveSegmented.item value={"list"}>{"List view"}</AveSegmented.item>
                            <AveSegmented.item value={"compact"}>{"Compact"}</AveSegmented.item>
                        </AveSegmented>
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"Segmented (vertical)"} noTranslate={true} />}
                    control={
                        <AveSegmented direction={"vertical"} defaultValue={"center"}>
                            <AveSegmented.item value={"left"}>{"Left"}</AveSegmented.item>
                            <AveSegmented.item value={"center"}>{"Center"}</AveSegmented.item>
                            <AveSegmented.item value={"right"}>{"Right"}</AveSegmented.item>
                            <AveSegmented.item value={"disabled"} disabled={true}>
                                {"Disabled"}
                            </AveSegmented.item>
                        </AveSegmented>
                    }
                />
            </AveSettingsPanel>
        </div>
    );
}

export default AveSettingsGeneral;
