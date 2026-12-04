import { call } from "@/ipc/client.ts";
import { AppConfig, commands, ConfigPatch } from "@/bindings.ts";

export const configApi = {
    /** Fetches a fresh backend snapshot; mutating it locally does not persist. */
    get: () => call(() => commands.getConfig()),

    /**
     * Replaces the whole configuration. The backend writes to disk **before**
     * committing in memory, so a rejection means nothing was persisted.
     */
    set: (cfg: AppConfig) => call(() => commands.setConfig(cfg)),

    /** Merges `patch` on the backend and resolves with the persisted result. */
    update: (cfg: ConfigPatch) => call(() => commands.updateConfig(cfg)),

    /** Restores every field to its default and resolves with the new config. */
    reset: () => call(() => commands.resetConfig()),

    /**
     * Restores the fields owned by one settings page (a tab id such as
     * `"general"`) and resolves with the merged configuration.
     */
    resetSection: (section: string) => call(() => commands.resetConfigSection(section)),
};
