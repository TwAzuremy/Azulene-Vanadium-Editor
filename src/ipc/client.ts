import {IpcError, normalizeError} from "./error";

/** IPC call options; `silent` doesn’t change error handling behavior right now. */
type Options = { silent?: boolean };

/**
 * Perform an IPC call and return a successful result;
 * if the call fails or returns an error status, throw a normalized IpcError.
 *
 * @param fn Function that executes an IPC command and returns the result with status
 * @param opts Call Options
 * @returns IPC Data returned by the command
 * @throws {IpcError} When the command returns an error, or the IPC call itself fails
 */
export async function call<T>(
    fn: () => Promise<{ status: "ok"; data: T } | { status: "error"; error: unknown }>,
    opts: Options = {}
): Promise<T> {
    let res: Awaited<ReturnType<typeof fn>>;

    try {
        res = await fn();
    } catch (e) {
        const err = normalizeError(e);

        throw new IpcError("Transport", err.message, e);
    }

    if (res.status === "error") {
        const err = normalizeError(res.error);
        // TODO: 接入 toast
        if (!opts.silent) console.error(err.message);

        throw err;
    }

    return res.data;
}