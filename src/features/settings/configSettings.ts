/**
 * Persistence helpers shared by the settings panels.
 *
 * Every panel edits the same configuration through `useConfigStore.update`, so
 * the write path is centralized here: one place to merge nested objects, one
 * place to report a failed write, and one definition of the shortcut defaults
 * that the key-mapping panel restores.
 */

import type { ConfigPatch, EditorConfig, KeymapConfig } from "@/bindings.ts";
import i18n from "i18next";
import { useConfigStore } from "@/stores/config.ts";
import { notification } from "@/stores/notification.ts";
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
