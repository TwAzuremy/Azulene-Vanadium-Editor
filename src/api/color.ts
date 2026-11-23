import { commands } from "@/bindings.ts";
import { call } from "@/ipc/client.ts";

/** Event the shell emits while the pointer moves over the screen. */
export const COLOR_PICK_PREVIEW_EVENT = "color-picker:preview";

/** Event the shell emits once the user confirms the colour with a left click. */
export const COLOR_PICK_PICKED_EVENT = "color-picker:picked";

/** Event the shell emits when the user backs out with a right click or Esc. */
export const COLOR_PICK_CANCELLED_EVENT = "color-picker:cancelled";

/** Payload of every colour-picker event: one `#rrggbb` string. */
export interface ColorPick {
    color: string;
}

/**
 * Start and stop calls are serialised through this chain so overlapping
 * requests cannot settle out of order. React's development StrictMode mounts
 * effects twice, which otherwise races a `stop` against the `start` that
 * follows it and leaves the second pick with no session.
 */
let pending: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = pending.then(task, task);
    pending = result.catch(() => undefined);
    return result;
}

/**
 * Screen colour sampling backed by the native shell.
 *
 * The shell owns the sampling loop and the global input hook: the frontend
 * opens a session, listens for preview events while the pointer moves, and the
 * session ends with either a picked or a cancelled event. That keeps every
 * platform-specific mechanism (GDI, AppKit, Xlib) on the Rust side and leaves
 * the frontend with `#rrggbb` strings.
 */
export const colorApi = {
    /**
     * Opens a pick session.
     *
     * Starting while a session is already open is a no-op, so a doubled effect
     * cannot install a second mouse hook.
     */
    start: (): Promise<void> =>
        enqueue(async () => {
            await call(() => commands.startColorPick());
        }),

    /**
     * Closes the open pick session, if any.
     *
     * The shell emits `color-picker:cancelled` when it closes a session that is
     * still waiting for input.
     */
    stop: (): Promise<void> =>
        enqueue(async () => {
            await call(() => commands.stopColorPick());
        }),
};
