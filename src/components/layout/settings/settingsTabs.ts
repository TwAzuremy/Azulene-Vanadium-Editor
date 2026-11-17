import type { AveSettingsTabPanel } from "@/components/common/settings-tab/AveSettingsTabContent.tsx";
import AveSettingsAbout from "./AveSettingsAbout.tsx";
import AveSettingsAppearance from "./AveSettingsAppearance.tsx";
import AveSettingsEditor from "./AveSettingsEditor.tsx";
import AveSettingsGeneral from "./AveSettingsGeneral.tsx";
import AveSettingsKeyMapping from "./AveSettingsKeyMapping.tsx";

/**
 * Every settings tab, in the order the bar draws them. Each entry carries the
 * panel it renders, so adding a section is a single edit here plus the section
 * component itself.
 *
 * `as const` keeps the ids as literals, which is what makes
 * {@link AveSettingsTabId} a closed union rather than `string`.
 */
export const SETTINGS_TABS = [
    {
        id: "general",
        icon: "general",
        labelKey: "ave.settings.tab-bar.general",
        content: AveSettingsGeneral,
    },
    {
        id: "key-mapping",
        icon: "keyboard",
        labelKey: "ave.settings.tab-bar.key-mapping",
        content: AveSettingsKeyMapping,
    },
    {
        id: "appearance",
        icon: "platte",
        labelKey: "ave.settings.tab-bar.appearance",
        content: AveSettingsAppearance,
    },
    {
        id: "editor",
        icon: "bracket",
        labelKey: "ave.settings.tab-bar.editor",
        content: AveSettingsEditor,
    },
    {
        id: "about",
        icon: "about",
        labelKey: "ave.settings.tab-bar.about",
        content: AveSettingsAbout,
    },
] as const satisfies readonly AveSettingsTabPanel[];

/** Ids of the sections in {@link SETTINGS_TABS}. */
export type AveSettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

/** Section the dialog opens on when it has no remembered tab. */
export const DEFAULT_SETTINGS_TAB: AveSettingsTabId = "general";
