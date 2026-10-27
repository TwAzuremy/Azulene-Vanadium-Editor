import { AppConfig, ConfigPatch } from "@/bindings.ts";
import { create } from "zustand/react";
import { configApi } from "@api/config.ts";
import { shallow } from "zustand/vanilla/shallow";

/**
 * Zustand store holding the application configuration — the single in-memory
 * source of truth on the frontend.
 *
 * Mutations go through {@link configApi} first and update the store only after
 * the backend confirms the write, mirroring the backend's persist-then-commit
 * invariant (`commands/config.rs`): the store never holds a value not on disk.
 *
 * `load()` de-duplicates concurrent callers through the module-level
 * {@link inflight} promise, so N callers produce one IPC request.
 *
 * `set()` / `update()` skip the store write when the resulting config is
 * shallow-equal to the current one (for `update`, the backend's merged result),
 * so Zustand does not notify subscribers for a write that changed nothing. The
 * comparison (`zustand/vanilla/shallow`) is shallow: if `AppConfig` ever gains a
 * nested object/array field, a fresh-but-deeply-equal reference (the norm across
 * IPC) compares unequal, and only the optimization is lost — never an update.
 */

/**
 * Store state and actions. Actions are stable references created once with the
 * store, so `useConfigStore((s) => s.load)` is safe in dependency arrays.
 */
interface ConfigStore {
    /** The loaded configuration, or `null` before the first successful load. */
    config: AppConfig | null;

    /** `true` while a `load()` is in flight; only `load()` writes it. */
    loading: boolean;

    /**
     * The error from the last `load()` attempt, or `null`. Typed `unknown`; in
     * practice an `IpcError`, since `call()` normalizes before rejecting.
     */
    error: unknown;

    /**
     * Loads the configuration, resolving with the cached value when possible.
     *
     * `force` bypasses the cache but **not** de-duplication: while a load is
     * already running, its promise is returned regardless of `force`.
     */
    load: (force?: boolean) => Promise<AppConfig>;

    /**
     * Replaces the configuration on the backend, then in the store.
     *
     * Resolves only after the backend has persisted the value, so the store is
     * never ahead of disk; on rejection it is left untouched.
     */
    set: (cfg: AppConfig) => Promise<void>;

    /**
     * Applies a partial patch on the backend and stores the merged result —
     * the backend's value, not the local patch, so any normalization it
     * performs is reflected too.
     *
     * Returns that merged object even when the store skips its update (see the
     * no-op short-circuit above).
     */
    update: (patch: ConfigPatch) => Promise<AppConfig>;
}

/**
 * Shared promise for an in-progress `load()`, at module scope on purpose: it is
 * a coordination primitive, not renderable state. Reset in `finally`, so a
 * subsequent `load()` starts a fresh request.
 */
let inflight: Promise<AppConfig> | null = null;

/** Zustand hook for the configuration store; see {@link ConfigStore}. */
export const useConfigStore = create<ConfigStore>((set, get) => ({
    config: null,
    loading: false,
    error: null,

    load: (force = false) => {
        const current = get().config;
        // Cache hit: resolve without touching `loading` / `error` or IPC;
        // `Promise.resolve` keeps the `Promise<AppConfig>` return type uniform.
        if (!force && current) return Promise.resolve(current);
        if (inflight) return inflight;

        set({ loading: true, error: null });
        inflight = configApi
            .get()
            .then((cfg) => {
                set({ config: cfg, loading: false });
                return cfg;
            })
            .catch((e) => {
                // Record the error, then re-throw for `await` callers. Clearing
                // `loading` here keeps both fields consistent in one microtask.
                set({ error: e, loading: false });
                throw e;
            })
            .finally(() => {
                inflight = null;
            });

        return inflight;
    },

    update: async (patch) => {
        const prev = get().config;

        const next = await configApi.update(patch);

        // Staleness guard: if another write (a concurrent `load()` / `set()` /
        // `update()`) landed during this round-trip, `next` is already stale —
        // committing it would clobber the newer value. Drop the store write and
        // still resolve with the backend's result for the caller.
        if (get().config !== prev) return next;

        // Skip `set` when the backend's result equals the current value, so no
        // subscriber is notified. Unreachable when `prev === null`.
        if (prev && shallow(prev, next)) return next;

        set({ config: next });
        return next;
    },

    set: async (cfg) => {
        const prev = get().config;
        await configApi.set(cfg);

        // Same staleness guard as `update`.
        if (get().config !== prev) return;

        // `prev === null` must notify.
        if (prev && shallow(prev, cfg)) return;

        set({ config: cfg });
    },
}));

/** Selector for the loaded configuration (`null` before the first load). */
export const selectConfig = (s: ConfigStore) => s.config;

/** Selector for the `load()` in-flight flag. */
export const selectLoading = (s: ConfigStore) => s.loading;

/** Selector for the raw last-`load()` error, or `null`. */
export const selectError = (s: ConfigStore) => s.error;
