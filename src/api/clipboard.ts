import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { ClipboardFiles } from "@type/explorer/fs.ts";

/**
 * System file clipboard API.
 *
 * The clipboard is the operating system's, not an app-local buffer: files cut
 * or copied in the explorer can be pasted in Explorer (and vice versa), because
 * the backend writes and reads the same `CF_HDROP` / `Preferred DropEffect`
 * formats the shell uses. That also means the contents can change without the
 * app knowing — read again right before an action instead of caching a result.
 */
export const clipboardApi = {
    /**
     * Reads the file paths currently on the clipboard.
     *
     * A clipboard holding text, an image or nothing returns an empty `paths`
     * list instead of failing, which is exactly what "paste is disabled" needs.
     *
     * @throws {IpcError} When the clipboard cannot be opened (another process
     * holds it) or its payload cannot be decoded.
     */
    readFiles: (): Promise<ClipboardFiles> => call(() => commands.readClipboardFiles()),

    /**
     * Replaces the clipboard with `paths`, as a copy or a cut.
     *
     * @param paths Absolute paths of the entries to place on the clipboard.
     * @param cut `true` marks a move (Explorer pastes as "cut"), `false` a copy.
     * @throws {IpcError} When `paths` is empty or the clipboard cannot be opened.
     */
    writeFiles: async (paths: string[], cut: boolean): Promise<void> => {
        await call(() => commands.writeClipboardFiles(paths, cut));
    },

    /** Replaces the clipboard with plain text, used by "Copy Path". */
    writeText: async (text: string): Promise<void> => {
        await call(() => commands.writeClipboardText(text));
    },

    /**
     * Empties the clipboard.
     *
     * Called after a cut-and-paste that actually moved the files, so a second
     * paste cannot point at paths that no longer exist.
     */
    clear: async (): Promise<void> => {
        await call(() => commands.clearClipboard());
    },
};
