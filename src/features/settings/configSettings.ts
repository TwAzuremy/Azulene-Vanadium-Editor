/**
 * Persistence helpers shared by the settings panels.
 *
 * Every panel edits the same configuration through `useConfigStore.update`, so
 * the write path is centralized here: one place to merge nested objects, one
 * place to report a failed write, and one definition of the shortcut defaults
 * that the key-mapping panel restores.
 */

import type { ColorOverrides, ConfigPatch, EditorConfig, KeymapConfig } from "@/bindings.ts";
import type { TFunction } from "i18next";
import type { AveConfirmDialogOptions } from "@ui/confirm-dialog/AveConfirmDialog.tsx";
import type { ColorMode } from "@/features/theme/colors.ts";
import i18n from "i18next";
import { configApi } from "@api/config.ts";
import { useConfigStore } from "@/stores/config.ts";
import { notification } from "@/stores/notification.ts";
import { applyTheme, resolveTheme } from "@/features/theme/theme.ts";
import { applyColorOverrides } from "@/features/theme/colors.ts";
import { switchLang } from "@/i18n/index.ts";
import { DEFAULT_LANG, isLangCode } from "@/i18n/langs.ts";
import { log } from "@/log/log.ts";

/**
 * Shortcut defaults, mirroring `KeymapConfig::default()` in
 * `src-tauri/src/config.rs`.
 *
 * The Rust side is authoritative (it fills the defaults when a config field is
 * absent), but the panel needs the same values to render a "reset this
 * shortcut" button without a round trip. Keep both definitions in sync.
 */
export const DEFAULT_KEYMAP: Required<KeymapConfig> = {
    save: ["ControlLeft", "KeyS"],
    closeTab: ["ControlLeft", "KeyW"],
    nextTab: ["ControlLeft", "Tab"],
    previousTab: ["ControlLeft", "ShiftLeft", "Tab"],
    find: ["ControlLeft", "KeyF"],
};

/**
 * Persists a configuration patch and reports failure to the user.
 *
 * Resolves to `true` when the backend stored the value. A rejected write is
 * logged and surfaced as a notification; the store is left unchanged, so the
 * panel keeps showing the previous value.
 */
export async function saveConfig(patch: ConfigPatch): Promise<boolean> {
    try {
        await useConfigStore.getState().update(patch);
        return true;
    } catch (error) {
        log.error("Failed to save settings:", error);
        notification.error(i18n.t("ave.notification.settings.save-failed"));
        return false;
    }
}

/**
 * Persists an editor-setting patch.
 *
 * `ConfigPatch` replaces the nested `editor` object wholesale (the Rust macro
 * only merges the top level), so the patch is merged onto the current value
 * first; sending the partial object alone would reset every other editor field
 * to its default.
 */
export async function saveEditor(patch: Partial<EditorConfig>): Promise<boolean> {
    const current = useConfigStore.getState().config?.editor;
    return saveConfig({ editor: { ...current, ...patch } });
}

/**
 * Persists a shortcut-map patch, merged onto the current map for the same
 * reason as {@link saveEditor}.
 */
export async function saveKeymap(patch: Partial<KeymapConfig>): Promise<boolean> {
    const current = useConfigStore.getState().config?.keymap;
    return saveConfig({ keymap: { ...DEFAULT_KEYMAP, ...current, ...patch } });
}

/**
 * Persists one colour override for one theme mode.
 *
 * `ConfigPatch` replaces the nested `colors` object wholesale for the same
 * reason as `editor`, so both mode maps are rebuilt from the current value: a
 * patch carrying only the edited mode would reset the other one to its default.
 */
export async function saveColorOverride(
    id: string,
    mode: ColorMode,
    value: string,
): Promise<boolean> {
    const current = useConfigStore.getState().config?.colors;
    const next: ColorOverrides = {
        light: { ...current?.light },
        dark: { ...current?.dark },
    };

    next[mode] = { ...next[mode], [id]: value };
    return saveConfig({ colors: next });
}

/**
 * Drops one colour override, returning that colour to the stylesheet default
 * for the mode. The other mode and every other colour are preserved.
 */
export async function clearColorOverride(id: string, mode: ColorMode): Promise<boolean> {
    const current = useConfigStore.getState().config?.colors;
    const next: ColorOverrides = {
        light: { ...current?.light },
        dark: { ...current?.dark },
    };

    const modeColors: { [key: string]: string } = { ...next[mode] };
    delete modeColors[id];
    next[mode] = modeColors;
    return saveConfig({ colors: next });
}

/**
 * Settings pages whose configuration can be reset on their own.
 *
 * The strings are the tab ids from `settingsTabs.ts`, so a new page only needs
 * its field group added to `reset_config_section` in
 * `src-tauri/src/commands/config.rs` before it can use this type.
 */
export type SettingsSection = "general" | "key-mapping" | "appearance" | "editor";

/**
 * Restores the defaults of one settings page and re-applies the settings that
 * live outside the store.
 *
 * The backend returns the whole merged configuration, so the already-persisted
 * result is committed rather than written back with `set()`. General owns the
 * interface language and appearance owns the theme, so those two sections also
 * refresh the running session; without it the page would keep the old language
 * or colours until the next launch. Resolves to `true` when the reset landed.
 */
export async function resetSettingsSection(section: SettingsSection): Promise<boolean> {
    let reset: Awaited<ReturnType<typeof configApi.resetSection>>;

    try {
        reset = await configApi.resetSection(section);
    } catch (error) {
        log.error(`Failed to reset the ${section} settings section:`, error);
        notification.error(i18n.t("ave.notification.settings.save-failed"));
        return false;
    }

    useConfigStore.getState().commit(reset);

    if (section === "appearance") {
        applyTheme(resolveTheme(reset));
        applyColorOverrides(reset);
    } else if (section === "general") {
        const resetLanguage = reset.language;
        const nextLanguage =
            resetLanguage !== undefined && isLangCode(resetLanguage) ? resetLanguage : DEFAULT_LANG;

        // Switching while the notification below still shows the old language is
        // fine: the message is rendered through i18n after this resolves.
        try {
            await switchLang(nextLanguage);
        } catch (error) {
            log.error("Failed to switch the interface language after the reset:", error);
        }
    }

    notification.success(i18n.t("ave.settings.reset.done"));
    return true;
}

/**
 * Prompt options shared by every page's "reset this page" action.
 *
 * Centralised so the four pages cannot drift apart: the dialog warns that only
 * this page changes, which is the difference between this action and General's
 * "reset all settings".
 */
export function currentPageResetPrompt(t: TFunction): AveConfirmDialogOptions {
    return {
        title: t("ave.settings.reset.confirm-title"),
        content: t("ave.settings.reset.confirm-content"),
        confirmText: t("ave.settings.reset.action"),
        highlight: "cancel",
        danger: "confirm",
        closable: false,
    };
}
