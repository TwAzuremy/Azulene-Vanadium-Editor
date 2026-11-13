import { create } from "zustand/react";

/**
 * Paths that were cut and are waiting to be pasted.
 *
 * The system clipboard already carries the cut/copy flag, but it cannot colour
 * the rows: that needs app state. It lives in a store rather than on the DOM
 * because the file list is virtualized — a row that scrolls out of view is
 * unmounted and rebuilt from `rows`, so an attribute written once at cut time
 * would disappear as soon as the user scrolls.
 *
 * The list is reset whenever the clipboard stops being a pending cut (copying,
 * pasting a cut, or writing text), which is what makes the placeholder colour
 * accurate rather than merely sticky.
 */
type FileClipboardStore = {
    /** Absolute paths of entries that were cut in this app. */
    cutPaths: string[];

    /** Replaces the cut marks, e.g. with the single entry that was cut. */
    markCut: (paths: string[]) => void;

    /** Clears the marks; the entries are no longer pending a move. */
    clearCut: () => void;
};

/** Zustand store consumed by {@link AveTreeNode} through its `cut` prop. */
export const useFileClipboardStore = create<FileClipboardStore>((set) => ({
    cutPaths: [],

    markCut: (paths) => {
        set({ cutPaths: [...paths] });
    },

    clearCut: () => {
        set({ cutPaths: [] });
    },
}));
