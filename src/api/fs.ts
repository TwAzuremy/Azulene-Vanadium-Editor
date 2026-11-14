import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { FileEntry, MovePlan, MoveResult, PastePlan, PasteResult } from "@type/explorer/fs.ts";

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
     * anything is written, so a failure leaves the filesystem untouched — unless
     * `overwrite` is set, in which case the entries {@link PastePlan.conflicts}
     * named are replaced instead.
     *
     * @param target File or folder that was right-clicked.
     * @param targetIsFolder Whether `target` is the destination folder itself.
     * @param paths Absolute paths of the clipboard entries.
     * @param cut Whether the entries were cut (`true`) or copied (`false`).
     * @param overwrite Whether existing same-name entries may be replaced.
     */
    paste: (
        target: string,
        targetIsFolder: boolean,
        paths: string[],
        cut: boolean,
        overwrite = false,
    ): Promise<PasteResult> =>
        call(() => commands.pasteFiles(target, targetIsFolder, paths, cut, overwrite)),

    /**
     * Predicts what pasting `paths` into `target` would collide with.
     *
     * A drop from another application asks before writing: a same-name entry in
     * the destination would be replaced, and folders would merge into each
     * other. `conflicts` lists those destination entries so the caller can ask
     * for permission once, covering all of them. Nothing is written here.
     *
     * @param target File or folder the entries were dropped on.
     * @param targetIsFolder Whether `target` is the destination folder itself.
     * @param paths Absolute paths of the entries to paste.
     */
    planPaste: (target: string, targetIsFolder: boolean, paths: string[]): Promise<PastePlan> =>
        call(() => commands.planPaste(target, targetIsFolder, paths)),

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
     * Predicts what moving `source` into `destination` would do.
     *
     * Drag and drop asks before writing: a folder dropped onto a folder of the
     * same name merges, but a same-name file inside either side would be
     * replaced. `conflicts` lists those files so the caller can ask for
     * permission once, covering all of them. Nothing is written here.
     *
     * @param source Absolute path of the dragged entry.
     * @param destination Absolute path of the folder to move it into.
     */
    planMove: (source: string, destination: string): Promise<MovePlan> =>
        call(() => commands.planMove(source, destination)),

    /**
     * Moves `source` into the folder `destination`.
     *
     * Folders merge with an existing folder of the same name; files and nested
     * files are only replaced when `overwrite` is `true`. The returned `folders`
     * lists every directory whose listing changed, so the explorer can refresh
     * the destination and the old parent in one pass.
     *
     * @param source Absolute path of the entry to move.
     * @param destination Absolute path of the destination folder.
     * @param overwrite Whether existing same-name files may be replaced.
     */
    move: (source: string, destination: string, overwrite: boolean): Promise<MoveResult> =>
        call(() => commands.movePath(source, destination, overwrite)),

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
