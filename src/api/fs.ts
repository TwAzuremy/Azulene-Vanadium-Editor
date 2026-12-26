import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { FileEntry, MovePlan, MoveResult, PastePlan, PasteResult } from "@type/explorer/fs.ts";

/**
 * Filesystem API for the explorer. Path validation and entry mapping happen at
 * the IPC boundary in `commands/fs.rs`.
 */
export const fsApi = {
    /** Lists the direct children of `path`: folders first, then case-insensitive by name. */
    list: (path: string): Promise<FileEntry[]> => call(() => commands.listDir(path)),

    /**
     * Pastes clipboard entries beside `target`, or into it when `targetIsFolder`.
     * `cut` moves instead of copying; conflicts are rejected before writing unless
     * `overwrite` replaces them.
     */
    paste: (
        target: string,
        targetIsFolder: boolean,
        paths: string[],
        cut: boolean,
        overwrite = false,
    ): Promise<PasteResult> =>
        call(() => commands.pasteFiles(target, targetIsFolder, paths, cut, overwrite)),

    /** Reports the entries a paste would conflict with, without writing anything. */
    planPaste: (target: string, targetIsFolder: boolean, paths: string[]): Promise<PastePlan> =>
        call(() => commands.planPaste(target, targetIsFolder, paths)),

    /** Creates a file or folder and returns its absolute path. */
    create: (parent: string, name: string, isFolder: boolean): Promise<string> =>
        call(() => commands.createEntry(parent, name, isFolder)),

    /** Renames an entry in place and returns its new absolute path. */
    rename: (path: string, newName: string): Promise<string> =>
        call(() => commands.renameEntry(path, newName)),

    /**
     * Reports the files a move would replace. A same-name folder merges, but
     * same-name files are listed as conflicts.
     */
    planMove: (source: string, destination: string): Promise<MovePlan> =>
        call(() => commands.planMove(source, destination)),

    /**
     * Moves an entry into a folder, merging folders and replacing files only when
     * `overwrite` is set. `folders` lists every listing that changed.
     */
    move: (source: string, destination: string, overwrite: boolean): Promise<MoveResult> =>
        call(() => commands.movePath(source, destination, overwrite)),

    /** Moves an entry to the recycle bin without confirmation. */
    remove: async (path: string, workspace: string): Promise<void> => {
        await call(() => commands.deleteEntry(path, workspace));
    },

    /** Restores the most recent deletion from `workspace`, returning its old path. */
    undoLastDeletion: async (workspace: string): Promise<string | null> => {
        return call(() => commands.undoLastDelete(workspace));
    },
};
