import {AppConfig, ConfigPatch} from "@/bindings.ts";
import {create} from "zustand/react";
import {configApi} from "@api/config.ts";

/**
 * Zustand store holding the application configuration.
 *
 * Acts as the single in-memory source of truth for configuration on the
 * frontend. All mutations go through {@link configApi} first and only update
 * the store **after** the backend confirms the write — consistent with the
 * backend's persist-then-commit invariant (see `commands/config.rs`), so the
 * store never holds a value not on disk.
 *
 * ## Shapes
 *
 * - {@link ConfigStore} — the store state and actions.
 * - {@link useConfigStore} — the hook returned by `zustand`'s `create`.
 * - `selectConfig` / `selectLoading` / `selectError` — memo-friendly
 *   selectors; prefer these over inline `(s) => s.x` lambdas so subscribers
 *   only re-render when the selected slice actually changes.
 *
 * ## Loading semantics
 *
 * `load()` is cache-aware and de-duplicated:
 *
 * - if a config is already in state and `force` is false, it resolves with
 *   the cached value **synchronously** (no IPC round-trip),
 * - if a load is already in flight, the same promise is returned to every
 *   caller (the {@link inflight} module variable), so N concurrent callers
 *   produce exactly one IPC call,
 * - otherwise it starts a load, toggles {@link ConfigStore.loading}, and
 *   clears {@link inflight} when it settles.
 */
interface ConfigStore {
    /**
     * The currently loaded configuration, or `null` before the first
     * successful load.
     *
     * `null` is meaningful — it distinguishes "not loaded yet" from "loaded
     * and empty" (the latter is impossible, since `AppConfig` is a full
     * struct). Code that needs a guaranteed value should call `load()` first.
     */
    config: AppConfig | null;

    /**
     * `true` while a `load()` is in flight. Only `load()` sets this;
     * `set()` and `update()` do **not** toggle it (see their docs).
     *
     * Useful for spinners on the initial load. Because concurrent `load()`
     * calls share one promise (see {@link inflight}), `loading` is a single
     * boolean rather than a counter — it flips to `false` when the shared
     * promise settles, regardless of how many callers awaited it.
     */
    loading: boolean;

    /**
     * The error from the last `load()` attempt, or `null`. Cleared when a new
     * `load()` starts.
     *
     * Typed `unknown` because it holds whatever `configApi.get()` rejected
     * with. In practice that is almost always an `IpcError` (see
     * `ipc/error.ts`) because `call()` normalizes before rejecting, but the
     * store does not narrow it — use `normalizeError(err)` at the display
     * site if you need `kind` / `message`.
     *
     * Like {@link ConfigStore.loading}, this is only written by `load()`.
     */
    error: unknown;

    /**
     * Loads the configuration, returning the resolved value.
     *
     * @param force - When `true`, skips the cache check and fetches from the
     *   backend even if a config is already in state. Note that this does
     *   **not** bypass {@link inflight}: if a load is already running, the
     *   existing promise is returned regardless of `force`.
     * @returns The loaded (or cached) config.
     * @throws Whatever `configApi.get()` rejects with (typically an
     *   {@link IpcError}). On rejection, `error` is set and `loading` is
     *   cleared, and the rejection is re-thrown so callers can react.
     */
    load: (force?: boolean) => Promise<AppConfig>;

    /**
     * Replaces the configuration with `cfg` on the backend and in the store.
     *
     * Resolves only after the backend has persisted the value, so the store
     * is never ahead of disk.
     *
     * @throws Whatever `configApi.set()` rejects with. On failure the store
     *   is left untouched — the previous config remains authoritative.
     */
    set: (cfg: AppConfig) => Promise<void>;

    /**
     * Applies a partial patch on the backend, then stores the merged result.
     *
     * Unlike {@link ConfigStore.set}, only the fields present in `patch` are
     * changed; everything else is left as-is by the backend.
     *
     * @returns The merged configuration as persisted by the backend. Storing
     *   the backend's result (rather than applying the patch locally) keeps
     *   the store in sync with any defaults or normalization the backend
     *   performs.
     * @throws Whatever `configApi.update()` rejects with. On failure the
     *   store is left untouched.
     */
    update: (patch: ConfigPatch) => Promise<AppConfig>;
}

/**
 * Shared promise for an in-progress `load()`.
 *
 * Kept at **module scope** rather than in store state on purpose: it is a
 * coordination primitive, not renderable state. Putting it in the store would
 * trigger re-renders whenever it changes and expose an implementation detail
 * to selectors. Reset to `null` in the promise's `finally`, so a subsequent
 * `load()` after the current one settles starts a fresh request.
 *
 * Not exported; callers share loads by calling `load()` again, not by
 * reaching for this value.
 */
let inflight: Promise<AppConfig> | null = null;

/**
 * Zustand hook for the configuration store.
 *
 * See {@link ConfigStore} for the shape and the per-action contracts.
 *
 * @example
 * ```tsx
 * const config = useConfigStore(selectConfig);
 * const load = useConfigStore((s) => s.load);
 *
 * useEffect(() => { void load(); }, [load]);
 * ```
 */
export const useConfigStore = create<ConfigStore>((set, get) => ({
    config: null,
    loading: false,
    error: null,

    load: (force = false) => {
        const current = get().config;
        // Cache hit: resolve immediately without touching `loading` / `error`
        // or starting an IPC call. `Promise.resolve` keeps the return type
        // uniform (`Promise<AppConfig>`), so callers can always `await`.
        if (!force && current) return Promise.resolve(current);
        // Join an existing load rather than starting a second one. Note this
        // applies even when `force` is true: "force" only bypasses the cache,
        // not de-duplication.
        if (inflight) return inflight;

        set({loading: true, error: null});
        inflight = configApi
            .get()
            .then((cfg) => {
                set({config: cfg, loading: false});
                return cfg;
            })
            .catch((e) => {
                // Record the error for UI binding, then re-throw so `await`
                // callers still see the failure. Clearing `loading` here
                // (rather than only in `finally`) keeps the two state fields
                // consistent within the same microtask.
                set({error: e, loading: false});
                throw e;
            })
            .finally(() => {
                // Clear the shared promise so the next `load()` starts fresh.
                // Runs after both `then` and `catch`, so `inflight` is always
                // null once the chain settles.
                inflight = null;
            });

        return inflight;
    },

    update: async (patch) => {
        // Backend is the source of truth: wait for the persisted, merged
        // result instead of applying `patch` locally, so anything the backend
        // normalizes is reflected here too.
        const next = await configApi.update(patch);
        set({config: next});

        return next;
    },

    set: async (cfg) => {
        // Persist first; only then update the store, matching the backend's
        // persist-then-commit ordering. A rejection therefore leaves the
        // store consistent with whatever is still on disk.
        await configApi.set(cfg);

        set({config: cfg});
    },
}));

/**
 * Selector for the loaded configuration.
 *
 * @param s - Store state.
 * @returns possibly `null` before first load.
 */
export const selectConfig = (s: ConfigStore) => s.config;

/**
 * Selector for the `load()` in-flight flag.
 *
 * @param s - Store state.
 * @returns `true` while a load is running.
 */
export const selectLoading = (s: ConfigStore) => s.loading;

/**
 * Selector for the last `load()` error.
 *
 * @param s - Store state.
 * @returns The raw error value (typically an `IpcError`), or `null`.
 */
export const selectError = (s: ConfigStore) => s.error;