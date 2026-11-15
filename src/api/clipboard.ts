import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { ClipboardFiles } from "@type/explorer/fs.ts";

/**
 * System file clipboard. The backend uses the shell's own formats, so entries
 * can be pasted between this app and Explorer; read the clipboard again before
 * each action rather than caching it.
 */
export const clipboardApi = {
    /** Reads the file paths. Other clipboard contents yield an empty list. */
    readFiles: (): Promise<ClipboardFiles> => call(() => commands.readClipboardFiles()),

    /** Replaces the clipboard with `paths`, as a copy or a cut. */
    writeFiles: async (paths: string[], cut: boolean): Promise<void> => {
        await call(() => commands.writeClipboardFiles(paths, cut));
    },

    /** Replaces the clipboard with plain text, used by "Copy Path". */
    writeText: async (text: string): Promise<void> => {
        await call(() => commands.writeClipboardText(text));
    },

    /** Empties the clipboard after a move, so stale paths cannot be pasted again. */
    clear: async (): Promise<void> => {
        await call(() => commands.clearClipboard());
    },
};
