import { useTranslation } from "react-i18next";
import type { KeymapConfig } from "@/bindings.ts";
import type { KeybindKeys } from "@/lib/keybind/keybind.ts";
import AveText from "@ui/text/AveText.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveSettingsResetPanel from "@layout/settings/AveSettingsResetPanel.tsx";
import AveKeybind from "@ui/keybind/AveKeybind.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { notification } from "@/stores/notification.ts";
import { hasPrimaryModifier } from "@/features/shortcuts/shortcuts.ts";
import { DEFAULT_KEYMAP, saveKeymap } from "@/features/settings/configSettings.ts";

/** Rows rendered in the panel, in display order. */
const SHORTCUT_ROWS: {
    field: keyof KeymapConfig;
    headingKey: string;
    descriptionKey?: string;
}[] = [
    {
        field: "save",
        headingKey: "ave.settings.key-mapping.save",
        descriptionKey: "ave.settings.key-mapping.save.description",
    },
    {
        field: "closeTab",
        headingKey: "ave.settings.key-mapping.close-tab",
        descriptionKey: "ave.settings.key-mapping.close-tab.description",
    },
    { field: "nextTab", headingKey: "ave.settings.key-mapping.next-tab" },
    { field: "previousTab", headingKey: "ave.settings.key-mapping.previous-tab" },
    {
        field: "find",
        headingKey: "ave.settings.key-mapping.find",
        descriptionKey: "ave.settings.key-mapping.find.description",
    },
];

/**
 * The "Key Mapping" settings tab: one recorder per global shortcut.
 *
 * The bindings are stored as `KeyboardEvent.code` lists (see
 * `KeymapConfig` in `src-tauri/src/config.rs`), which is exactly what
 * {@link AveKeybind} records, so no key-name translation happens here.
 *
 * A recording without Ctrl, Alt or Win is rejected: a bare key would fire while
 * typing in the editor. `Esc` clears a binding, and the trailing button restores
 * the shipped default for that row.
 */
function AveSettingsKeyMapping() {
    const { t } = useTranslation();
    const keymap = useConfigStore((state) => state.config?.keymap);

    function changeShortcut(field: keyof KeymapConfig, keys: KeybindKeys | null): void {
        const next = keys ?? [];

        if (next.length > 0 && !hasPrimaryModifier(next)) {
            notification.warning(t("ave.notification.keybind.modifier-required"));
            return;
        }

        void saveKeymap({ [field]: next });
    }

    return (
        <div className={"ave-settings__key-mapping"}>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.key-mapping.shortcuts"} />}>
                {SHORTCUT_ROWS.map((row) => (
                    <AveSettingsOption
                        key={row.field}
                        heading={<AveText tKey={row.headingKey} />}
                        subheading={
                            row.descriptionKey === undefined ? undefined : (
                                <AveText tKey={row.descriptionKey} />
                            )
                        }
                        control={
                            <>
                                <AveKeybind
                                    value={keymap?.[row.field] ?? DEFAULT_KEYMAP[row.field]}
                                    onChange={(keys) => changeShortcut(row.field, keys)}
                                />
                                <AveButton
                                    className={"reset-button"}
                                    icon={<AveIcon name={"reset"} size={"small"} />}
                                    variant={"primary"}
                                    aria-label={t("ave.settings.key-mapping.reset")}
                                    onClick={() =>
                                        void saveKeymap({ [row.field]: DEFAULT_KEYMAP[row.field] })
                                    }
                                />
                            </>
                        }
                    />
                ))}
            </AveSettingsPanel>
            <AveSettingsResetPanel
                section={"key-mapping"}
                descriptionKey={"ave.settings.key-mapping.reset.current-description"}
            />
        </div>
    );
}

export default AveSettingsKeyMapping;
