import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";

/**
 * Dragging entries out of the explorer. The shell owns the native drag loop, so
 * the frontend only asks for it to start and never sees the drag itself.
 */
export const dragApi = {
    /**
     * Starts a copy drag of `paths`; resolves only when the user drops or
     * cancels, so callers must not block on it.
     */
    out: async (paths: string[]): Promise<void> => {
        await call(() => commands.dragOut(paths));
    },
};
