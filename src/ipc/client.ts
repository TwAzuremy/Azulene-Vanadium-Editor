import { IpcError, normalizeError } from "./error";
import { log } from "@/log/log.ts";

/**
 * Options for {@link call}.
 *
 * `silent` only suppresses the command-error log, never control flow; transport
 * failures are not affected and are always reported by the caller.
 */
type Options = { silent?: boolean };

/**
 * Executes a Tauri IPC command and unwraps its tagged result.
 *
 * The generated `commands.*` bindings resolve to
 * `{status: "ok", data} | {status: "error", error}` instead of throwing; this
 * helper normalizes both failure modes into a thrown {@link IpcError}, so
 * callers never branch on `res.status`:
 *
 * - thunk rejects (IPC unavailable, serialization crash, missing command, …) →
 *   `"Transport"`, the original value kept as `cause` — unless the rejection is
 *   already an `IpcError`, which is rethrown unchanged so its `kind` survives;
 * - resolves with `status: "error"` → the embedded `{kind, message}` is
 *   normalized and thrown, its message also logged via `log.error` unless
 *   `opts.silent`.
 *
 * Success returns the command's `data` directly, with no wrapper.
 *
 * @throws {IpcError} On either failure mode — `opts.silent` does not suppress it.
 */
export async function call<T>(
    fn: () => Promise<{ status: "ok"; data: T } | { status: "error"; error: unknown }>,
    opts: Options = {},
): Promise<T> {
    let res: Awaited<ReturnType<typeof fn>>;

    try {
        res = await fn();
    } catch (e) {
        // If the rejection is already an `IpcError`, its `kind` is authoritative —
        // rethrowing it unchanged preserves e.g. a `"Command"`/`"Validation"` tag
        // that re-tagging as `"Transport"` would silently destroy. This also keeps
        // the original `cause` intact.
        if (e instanceof IpcError) throw e;

        // Transport-level failure: normalize whatever the thunk threw (string,
        // Error, arbitrary rejection value) and tag it `"Transport"`.
        const err = normalizeError(e);

        throw new IpcError("Transport", err.message, e);
    }

    if (res.status === "error") {
        // Command-level failure: the round-trip succeeded but the backend
        // reported an error (e.g. `AppError` from `error.rs`).
        const err = normalizeError(res.error);
        if (!opts.silent) log.error(err.message);

        throw err;
    }

    return res.data;
}
