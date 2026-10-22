import {AppConfig, ConfigPatch} from "@/bindings.ts";
import {create} from "zustand/react";
import {configApi} from "@api/config.ts";

interface ConfigStore {
    config: AppConfig | null;
    loading: boolean;
    error: unknown;

    load: (force?: boolean) => Promise<AppConfig>;
    set: (cfg: AppConfig) => Promise<void>;
    update: (patch: ConfigPatch) => Promise<AppConfig>;
}

let inflight: Promise<AppConfig> | null = null;

export const useConfigStore = create<ConfigStore>((set, get) => ({
    config: null,
    loading: false,
    error: null,

    load: (force = false) => {
        const current = get().config;
        if (!force && current) return Promise.resolve(current);
        if (inflight) return inflight;

        set({loading: true, error: null});
        inflight = configApi
            .get()
            .then((cfg) => {
                set({config: cfg, loading: false});
                return cfg;
            })
            .catch((e) => {
                set({error: e, loading: false});
                throw e;
            })
            .finally(() => {
                inflight = null;
            });

        return inflight;
    },

    update: async (patch) => {
        const next = await configApi.update(patch);
        set({config: next});

        return next;
    },

    set: async (cfg) => {
        await configApi.set(cfg);

        set({config: cfg});
    },
}));

export const selectConfig = (s: ConfigStore) => s.config;
export const selectLoading = (s: ConfigStore) => s.loading;
export const selectError = (s: ConfigStore) => s.error;