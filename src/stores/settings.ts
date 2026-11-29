import { create } from "zustand/react";
import { DEFAULT_SETTINGS_TAB, type AveSettingsTabId } from "@layout/settings/settingsTabs.ts";

/**
 * Settings dialog UI state, backed by Zustand.
 *
 * The dialog mounts and unmounts around every open, so a `useState` inside
 * `AveSettings` would reset the section each time. Keeping the choice here — the
 * store outlives the dialog — makes reopening land on the last viewed section,
 * which is what users expect from a multi-page settings screen.
 *
 * This is deliberately *not* part of `AppConfig`: the last section is a view
 * preference, not a setting worth persisting to disk, and adding it to the
 * configuration would show up in the patch/bindings surface for no user value.
 */
type SettingsState = {
    /** Section selected in the dialog; also the tab restored on the next open. */
    activeTab: AveSettingsTabId;

    /** Selects the section shown in the content area. */
    setActiveTab: (tab: AveSettingsTabId) => void;
};

/** Zustand hook for the settings dialog state. */
export const useSettingsStore = create<SettingsState>((set) => ({
    activeTab: DEFAULT_SETTINGS_TAB,

    setActiveTab: (activeTab) => set({ activeTab }),
}));
