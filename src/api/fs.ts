import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { FileEntry, PasteResult } from "@type/explorer/fs.ts";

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

    /**
     * Pastes the clipboard entries into the folder that owns `target`.
     *
     * When `targetIsFolder` is `false`, `target` is a file and the entries are
     * pasted **beside** it, into its parent folder: pasting onto a file has no
     * other meaning, and the backend resolves the parent so every caller does
     * not have to.
     *
     * `cut` selects a move instead of a copy. Conflicts are rejected before
     * anything is written, so a failure leaves the filesystem untouched.
     *
     * @param target File or folder that was right-clicked.
     * @param targetIsFolder Whether `target` is the destination folder itself.
     * @param paths Absolute paths of the clipboard entries.
     * @param cut Whether the entries were cut (`true`) or copied (`false`).
     */
    paste: (
        target: string,
        targetIsFolder: boolean,
        paths: string[],
        cut: boolean,
    ): Promise<PasteResult> => call(() => commands.pasteFiles(target, targetIsFolder, paths, cut)),

    /**
     * Creates a new file or folder named `name` inside `parent`.
     *
     * Nothing exists on disk while the draft row is being named: this is called
     * once the name is committed, and the returned absolute path is what the
     * caller can reveal or open next. The backend re-validates the name and
     * rejects an existing target before anything is created.
     *
     * @param parent Absolute path of the destination directory.
     * @param name Bare name for the new entry.
     * @param isFolder Whether to create a directory instead of an empty file.
     */
    create: (parent: string, name: string, isFolder: boolean): Promise<string> =>
        call(() => commands.createEntry(parent, name, isFolder)),

    /**
     * Renames the entry at `path` to `newName` inside its current directory.
     *
     * The backend re-validates the name — the input's keystroke filter is a
     * convenience, not a guarantee — and returns the entry's new absolute path,
     * which open tabs use to rebase their identity.
     *
     * @param path Absolute path of the entry to rename.
     * @param newName New bare name (no directory separators).
     */
    rename: (path: string, newName: string): Promise<string> =>
        call(() => commands.renameEntry(path, newName)),

    /**
     * Moves the entry at `path` to the recycle bin.
     *
     * Deliberately asks for no confirmation: the menu action is the decision,
     * and the entry stays recoverable from the bin.
     *
     * @param path Absolute path of the file or folder to delete.
     */
    remove: async (path: string): Promise<void> => {
        await call(() => commands.deleteEntry(path));
    },
};
