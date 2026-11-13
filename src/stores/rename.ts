import { create } from "zustand/react";

/**
 * The entry currently being renamed in the explorer, if any.
 *
 * At most one row is editable at a time, so the state is a single path rather
 * than a set. The tree rows are virtualized: keeping this in a store (instead
 * of local state in `AveTreeNode`) means the editor survives a scroll that
 * unmounts the row and lets the file list pick the row that shows the input.
 */
type RenameState = {
    /** Absolute path of the entry being renamed, or `null`. */
    renamingPath: string | null;

    /** Starts editing the entry at `path`, replacing any previous one. */
    startRename: (path: string) => void;

    /** Leaves edit mode; a pending draft is dropped. */
    stopRename: () => void;
};

export const useRenameStore = create<RenameState>((set) => ({
    renamingPath: null,

    startRename: (path) => {
        set({ renamingPath: path });
    },

    stopRename: () => {
        set({ renamingPath: null });
    },
}));
