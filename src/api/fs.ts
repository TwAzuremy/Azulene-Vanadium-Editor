import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { FileEntry } from "@type/explorer/fs.ts";

/**
 * Explorer filesystem API.
 *
 * Local directory access lives on the Rust side (`commands/fs.rs`): the webview
 * cannot read filesystem paths itself, and path validation plus the
 * `FileEntry` mapping happen once, at the IPC boundary.
 */
export const fsApi = {
    /**
     * Lists the direct children of the absolute directory `path`.
     *
     * Entries come back folders first, then case-insensitively by name. The
     * walk is not recursive. A rejection is an `IpcError` whose `kind` is
     * `"Validation"` for a relative path or a non-directory, `"NotFound"` when
     * `path` does not exist, and `"Io"` when it cannot be read.
     *
     * @param path Absolute path of the directory to list.
     */
    list: (path: string): Promise<FileEntry[]> => call(() => commands.listDir(path)),
};
