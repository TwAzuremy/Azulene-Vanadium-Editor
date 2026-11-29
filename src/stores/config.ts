import { AppConfig, ConfigPatch } from "@/bindings.ts";
import { create } from "zustand/react";
import { configApi } from "@api/config.ts";
import { log } from "@/log/log.ts";
import { shallow } from "zustand/vanilla/shallow";

/**
 * Zustand store holding the application configuration — the single in-memory
 * source of truth on the frontend.
 *
 * Mutations go through {@link configApi} first and update the store only after
 * the backend confirms to write, mirroring the backend's persist-then-commit
 * invariant (`commands/config.rs`): the store never holds a value not on disk.
 *
 * `load()` de-duplicates concurrent callers through the module-level
 * {@link inflight} promise, so N callers produce one IPC request.
 *
 * Concurrency is ordered by a monotonically increasing sequence number rather
 * than object identity: every write attempt (`load` / `set` / `update`) claims
 * a `seq` at start, and a result is only committed when its `seq` exceeds
 * `lastAppliedSeq`. Identity comparison cannot order two concurrent writes
 * (a later-started-but-earlier-returning write would be committed, then a
 * newer writes result discarded), which would leave the store behind disk.
 *
 * `set()` / `update()` additionally skip the store write when the resulting
 * config is shallow-equal to the store's *current* value (checked after to
 * await, not from a pre-await snapshot, so a concurrent write that already
 * landed is observed), so Zustand does not notify subscribers for a White that
 * changed nothing. The comparison (`zustand/vanilla/shallow`) is shallow: if
 * `AppConfig` ever gains a nested object/array field, a fresh-but-deeply-equal
 * reference (the norm across IPC) compares unequal, and only the optimization
 * is lost — never an update.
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
     * The error from the last `load` / `set` / `update` attempt, or `null`.
     * Typed `unknown`; in practice an `IpcError`, since `call()` normalizes
     * before rejecting.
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

    /**
     * Stores a configuration that a backend command has already persisted,
     * without issuing another write.
     *
     * Used for commands whose own result is the new configuration (for example
     * `reset_config`): calling `set()` there would write the same document a
     * second time. Claims a sequence so a slower `load()` snapshot cannot
     * clobber the committed value.
     */
    commit: (cfg: AppConfig) => void;
}

/**
 * Shared promise for an in-progress `load()`, at module scope on purpose: it is
 * a coordination primitive, not renderable state. Reset in `finally`, so a
 * subsequent `load()` starts a fresh request.
 */
let inflight: Promise<AppConfig> | null = null;

/**
 * Monotonic sequence assigned at the *start* of every write attempt
 * (`load` / `set` / `update`). Because it is assigned before the IPC
 * round-trip, it reflects *launch order*, which matches backend processing
 * order for a single in-flight backend — so the sequence orders write results
 * correctly regardless of completion order.
 */
let writeSeq = 0;

/**
 * Highest sequence committed to the store. A write commits iff its own
 * sequence strictly exceeds this, i.e. no strictly-newer write has already
 * been applied. This replaces the previous identity check
 * (`get().config !== prev`), which could not tell "newer" from "older" and so
 * discarded a later writes (often larger) result.
 */
let lastAppliedSeq = 0;

/** Zustand hook for the configuration store; see {@link ConfigStore}. */
export const useConfigStore = create<ConfigStore>((set, get) => ({
    config: null,
    loading: false,
    error: null,

    load: (force = false) => {
        const current = get().config;
        // Cache hit: resolve without touching `loading` / `error` or IPC;
        // `Promise.resolve` keeps the `Promise<AppConfig>` return type uniform.
        if (!force && current) {
            log.debug("Configuration load served from the in-memory copy.");
            return Promise.resolve(current);
        }
        if (inflight) {
            log.debug("Configuration load already in flight, joining it.");
            return inflight;
        }

        set({ loading: true, error: null });
        log.debug("Loading the configuration.", { force });

        // Claim a sequence *before* the IPC. A newer write launched during our
        // round-trip will hold a higher seq and cause us to be dropped below.
        const seq = ++writeSeq;

        inflight = configApi
            .get()
            .then((cfg) => {
                // Symmetric staleness guard (matching `set` / `update`): if a
                // newer write committed while our load was in flight, this
                // snapshot predates it — drop the store write rather than
                // clobber the newer value.
                if (seq > lastAppliedSeq) {
                    lastAppliedSeq = seq;
                    log.info("Configuration loaded:", cfg);
                    set({ config: cfg, loading: false });
                } else {
                    log.debug("Discarding a stale configuration load result.");
                    set({ loading: false });
                }
                // Resolve with the store's *current* value: after a drop, the
                // newer writes result is the truth, not our stale `cfg`.
                return get().config ?? cfg;
            })
            .catch((e) => {
                // Record the error, then re-throw for `await` callers. Clearing
                // `loading` here keeps both fields consistent in one microtask.
                log.error("Failed to load the configuration:", e);
                set({ error: e, loading: false });
                throw e;
            })
            .finally(() => {
                inflight = null;
            });

        return inflight;
    },

    update: async (patch) => {
        const seq = ++writeSeq;
        log.debug("Updating the configuration with:", patch);

        let next;

        try {
            next = await configApi.update(patch);
        } catch (error) {
            // A write the caller awaited failed: keep the error observable, then
            // re-throw so the caller's own handling still runs.
            log.error("Failed to update the configuration:", error);
            set({ error });
            throw error;
        }

        // Staleness guard via sequence: drop this write if a newer write has
        // already been committed. Unlike identity comparison, this preserves
        // later writes outcomes even when this writes result is "larger"
        // (e.g. two concurrent updates where the later backend state is a
        // superset of the earlier one). Caller still gets the backend result.
        if (seq <= lastAppliedSeq) {
            log.debug("Discarding a stale configuration update.");
            return next;
        }
        lastAppliedSeq = seq;

        // Re-read the store *after* to await — a concurrent write may have
        // landed, so the pre-await snapshot would be stale for the no-op check.
        const current = get().config;

        // Skip `set` when the backend's result equals the current value, so no
        // subscriber is notified. Unreachable when `current === null`.
        if (current && shallow(current, next)) {
            log.debug("Configuration update left the store unchanged.");
            return next;
        }

        log.debug("Configuration updated:", next);
        set({ config: next, error: null });
        return next;
    },

    set: async (cfg) => {
        const seq = ++writeSeq;
        log.debug("Replacing the configuration with:", cfg);

        try {
            await configApi.set(cfg);
        } catch (error) {
            // Mirror `update`: expose the failure, then let the caller decide.
            log.error("Failed to replace the configuration:", error);
            set({ error });
            throw error;
        }

        // Same staleness guard as `update`.
        if (seq <= lastAppliedSeq) {
            log.debug("Discarding a stale configuration replacement.");
            return;
        }
        lastAppliedSeq = seq;

        const current = get().config;

        // `current === null` must notify; otherwise skip when unchanged.
        if (current && shallow(current, cfg)) {
            log.debug("Configuration replacement left the store unchanged.");
            return;
        }

        log.debug("Configuration replaced:", cfg);
        set({ config: cfg, error: null });
    },

    commit: (cfg) => {
        // Claim a sequence like a real write: a `load()` that started earlier
        // but resolves later must not overwrite the persisted result.
        const seq = ++writeSeq;
        lastAppliedSeq = seq;

        const current = get().config;

        if (current && shallow(current, cfg)) {
            log.debug("Configuration commit left the store unchanged.");
            return;
        }

        log.debug("Configuration committed from a backend result:", cfg);
        set({ config: cfg, error: null });
    },
}));

/** Selector for the loaded configuration (`null` before the first load). */
export const selectConfig = (s: ConfigStore) => s.config;

/** Selector for the `load()` in-flight flag. */
export const selectLoading = (s: ConfigStore) => s.loading;

/** Selector for the raw last-`load()` error, or `null`. */
export const selectError = (s: ConfigStore) => s.error;
