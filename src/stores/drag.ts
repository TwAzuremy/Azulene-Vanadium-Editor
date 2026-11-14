import { create } from "zustand/react";

/**
 * Where the pointer currently is during a drag.
 *
 * `path === null` means the list's blank area, i.e. the workspace root: dropping
 * there moves the entry to the top of the workspace.
 */
export type DragTarget = { path: string | null };

type DragStore = {
    /** Absolute path of the entry being dragged, or `null` when idle. */
    draggingPath: string | null;

    /** Row under the pointer, or `{ path: null }` for the blank area. */
    target: DragTarget | null;

    startDrag: (path: string) => void;

    hover: (target: DragTarget | null) => void;

    endDrag: () => void;
};

/**
 * Drag state for the file list.
 *
 * Rows are virtualized and memoized, so the dragged entry and the current drop
 * target cannot live in either of them: scrolling would remount the row, and a
 * prop would re-render every row on every pointer move. The store keeps the drag
 * alive independently of rendering, and rows subscribe through boolean
 * selectors, so only the dragged row and the hovered row re-render.
 */
export const useDragStore = create<DragStore>((set) => ({
    draggingPath: null,

    target: null,

    startDrag: (path) => set({ draggingPath: path, target: null }),

    hover: (target) => set({ target }),

    endDrag: () => set({ draggingPath: null, target: null }),
}));
