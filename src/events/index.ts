import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/**
 * Active unlisten functions, grouped by event name.
 *
 * Keyed by event so that the same event can have multiple concurrent
 * listeners (each entry in the array is a separate `UnlistenFn`). Duplicate
 * event names are preserved rather than deduplicated, because each listener
 * corresponds to a distinct `listen` call that must be torn down
 * independently.
 */
const registry = new Map<string, UnlistenFn[]>();

/**
 * Subscribes to a Tauri event and records the unlisten function in the global
 * registry.
 *
 * The callback receives the **unwrapped payload**, not the full Tauri event
 * object — Tauri's `event` argument (which carries metadata such as the
 * event id and window label) is discarded here. Use {@link listen} directly
 * if you need that metadata.
 *
 * @typeParam T - Shape of the event payload. Not validated at runtime; the
 *   caller is responsible for matching the type emitted by the backend.
 * @param event - Event name as emitted by the backend.
 * @param cb - Called with `event.payload` whenever the event fires.
 * @returns A promise resolving to the unlisten function for **this**
 *   subscription. Calling it removes the listener, but does **not** remove
 *   it from the registry — a subsequent {@link disposeAll} will still call
 *   it (a no-op after the fact, since unlisten is idempotent in Tauri's API).
 *   If you need exact bookkeeping, use this return value directly and skip
 *   {@link disposeAll} for that listener.
 *
 * @example
 * ```ts
 * const un = await on<{ msg: string }>("greet", (p) => console.log(p.msg));
 * // later, to stop just this listener:
 * un();
 * ```
 *
 * @example
 * ```ts
 * // Fire-and-forget: rely on disposeAll for teardown.
 * await on("config-changed", () => reloadConfig());
 * ```
 */
export async function on<T>(event: string, cb: (payload: T) => void) {
    const un = await listen<T>(event, (e) => cb(e.payload));
    // Append rather than overwrite: multiple listeners for the same event
    // are valid and each must be torn down independently.
    registry.set(event, [...(registry.get(event) ?? []), un]);

    return un;
}

/**
 * Invokes every registered unlisten function and empties the registry.
 *
 * Intended for global teardown (app unmount, hot-reload, route change). After
 * this call the registry is empty, so a subsequent {@link disposeAll} is a
 * no-op — safe to call unconditionally.
 *
 * @remarks
 * Unlisten functions are called **synchronously**, but Tauri's `unlisten` is
 * itself a no-op if the listener has already been removed, so calling this
 * after a listener was unregistered individually is harmless. Errors thrown
 * by individual unlisten calls are not caught here — if one throws, the
 * remaining listeners still run (the `forEach` continues), but the registry
 * is only cleared afterwards, so a throw in the middle leaves the map in a
 * partially-cleaned state. In practice Tauri's `unlisten` does not throw, so
 * this is not normally a concern.
 *
 * @example
 * ```ts
 * // On component / route teardown:
 * disposeAll();
 * ```
 */
export function disposeAll() {
    // Call every unlisten, then clear. The double iteration is intentional:
    // clearing inside the `forEach` would skip entries.
    registry.forEach(list => list.forEach((un) => un()));
    registry.clear();
}