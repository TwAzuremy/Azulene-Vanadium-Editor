import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";

/**
 * Serialises watcher calls.
 *
 * Starting and stopping are carried out on blocking threads on the Rust side,
 * so two overlapping calls can settle out of order — React StrictMode mounts an
 * effect twice in development, which issues start → stop → start back to back.
 * Chaining them keeps the last request authoritative.
 */
let pending: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = pending.then(task, task);

    pending = next.catch(() => undefined);

    return next;
}

/**
 * Workspace filesystem watcher API.
 *
 * The backend watches the open workspace recursively (`ReadDirectoryChangesW`)
 * and emits `fs-changed` with the parent folders of changed entries, so the
 * explorer can re-list exactly those folders. Only one workspace is watched at
 * a time: starting another watch replaces the previous one.
 */
export const watchApi = {
    /**
     * Starts watching the absolute directory `path`, replacing any previous watch.
     *
     * @param path Absolute path of the workspace root.
     * @throws {IpcError} When `path` is not absolute, cannot be opened, or the
     * platform has no watcher implementation.
     */
    start: (path: string): Promise<void> =>
        enqueue(async () => {
            await call(() => commands.watchWorkspace(path));
        }),

    /** Stops the current watch; a no-op when nothing is being watched. */
    stop: (): Promise<void> =>
        enqueue(async () => {
            await call(() => commands.unwatchWorkspace());
        }),
};
