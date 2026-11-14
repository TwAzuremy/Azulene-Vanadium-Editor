import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";

/**
 * Dragging entries out of the explorer.
 *
 * Starting the drag is the shell's job, not the webview's: only the shell's own
 * drag loop can hand a file to another application, so the frontend never sees
 * the drag at all — it only asks for it to be started.
 */
export const dragApi = {
    /**
     * Starts a native drag of `paths` and resolves once the drag is over.
     *
     * The drag is offered as a **copy**: the entries belong to the workspace,
     * and a move performed by the file manager would take them out of it, which
     * the explorer never asked for.
     *
     * The promise settles only when the user drops or cancels, which can take
     * as long as they hold the mouse — callers must not wait for it before
     * returning to the event loop.
     *
     * @param paths Absolute paths of existing entries.
     */
    out: async (paths: string[]): Promise<void> => {
        await call(() => commands.dragOut(paths));
    },
};
