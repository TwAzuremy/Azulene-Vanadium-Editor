import {IpcError, normalizeError} from "./error";
import {log} from "@/log/log.ts";

/**
 * Options for {@link call}.
 *
 * @property silent - Suppresses the `console.error` log that normally
 *   accompanies a command-level error. The error is still thrown — `silent`
 *   only affects logging, never control flow. Transport errors (the `fn`
 *   thunk throwing) are **not** affected by this flag; they are always
 *   reported by the caller's `catch`, never logged here.
 */
type Options = { silent?: boolean };

/**
 * Executes a Tauri IPC command and unwraps its tagged result.
 *
 * Wraps the generated `commands.*` binding convention, which returns a
 * discriminated union `{status: "ok", data} | {status: "error", error}`
 * instead of throwing. This helper normalizes both failure modes into a
 * single thrown {@link IpcError}, so callers can `try`/`catch` uniformly and
 * never have to branch on `res.status`:
 *
 * - **Transport failure** — the thunk itself rejects (IPC unavailable,
 *   serialization crash, missing command, …). The underlying error is
 *   normalized and re-thrown as an `IpcError` with kind `"Transport"`,
 *   preserving the original error as its `cause`.
 * - **Command failure** — the thunk resolves with `status: "error"`. The
 *   embedded `error` (typically an `AppError` shape from the Rust side:
 *   `{kind, message}`) is normalized and thrown. Unless `opts.silent` is set,
 *   its message is also logged via `console.error`.
 *
 * On success the command's `data` is returned directly — no wrapper object,
 * no status field.
 *
 * @typeParam T - Type of the success payload. Inferred from `fn`'s return
 *   type; callers normally do not need to specify it.
 * @param fn - Thunk that invokes an IPC command and resolves to its tagged
 *   result. Usually a single call such as `() => commands.getConfig()`, but
 *   any `Promise` returning the same union shape is accepted.
 * @param opts - Call options. See {@link Options}.
 * @returns The command's `data` payload on success.
 * @throws {IpcError} When the transport fails, or the command returns
 *   `status: "error"`. Thrown unconditionally — `opts.silent` does not
 *   suppress it.
 *
 * @example
 * ```ts
 * const cfg = await call(() => commands.getConfig());
 * // cfg is AppConfig — no `{status, data}` unwrapping at the call site.
 * ```
 *
 * @example
 * ```ts
 * // Expected failure the UI already surfaces: skip the duplicate log.
 * try {
 *   await call(() => commands.readLang(code), { silent: true });
 * } catch (err) {
 *   if (err instanceof IpcError) console.error(err.message);
 * }
 * ```
 */
export async function call<T>(
    fn: () => Promise<{ status: "ok"; data: T } | { status: "error"; error: unknown }>,
    opts: Options = {}
): Promise<T> {
    let res: Awaited<ReturnType<typeof fn>>;

    try {
        res = await fn();
    } catch (e) {
        // Transport-level failure: the thunk itself threw. Normalise
        // whatever came out (could be a string, an Error, an arbitrary
        // rejection value) and tag it as "Transport" so callers can
        // distinguish it from a command-level error.
        const err = normalizeError(e);

        throw new IpcError("Transport", err.message, e);
    }

    if (res.status === "error") {
        // Command-level failure: the IPC round-trip succeeded but the
        // backend reported an error (e.g. AppError from `error.rs`).
        const err = normalizeError(res.error);
        // TODO: wire up a toast notification here — the console log is a
        // temporary stand-in and should be removed once the UI surfaces
        // errors itself.
        if (!opts.silent) log.error(err.message);

        throw err;
    }

    return res.data;
}