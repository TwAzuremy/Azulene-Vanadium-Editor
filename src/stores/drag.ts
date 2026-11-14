import { create } from "zustand/react";

/**
 * Where the pointer currently is during a drag.
 *
 * `path === null` means the list's blank area, i.e. the workspace root: dropping
 * there moves the entry to the top of the workspace.
 */
export type DragTarget = { path: string | null };

/** Pointer position of a drag, in the CSS pixels the viewport uses. */
export type DragPoint = { x: number; y: number };

type DragStore = {
    /** Absolute path of the entry being dragged, or `null` when idle. */
    draggingPath: string | null;

    /**
     * Whether the dragged entry is a folder.
     *
     * Kept next to the path so the drag ghost can show the same icon the row
     * does; the ghost only has the path, and asking the filesystem for the kind
     * of entry on every drag would be a round trip for a picture.
     */
    draggingFolder: boolean;

    /** Row under the pointer, or `{ path: null }` for the blank area. */
    target: DragTarget | null;

    /**
     * Latest pointer position, or `null` while the pointer is not the list's.
     *
     * Written on every move and read by the drag ghost's own frame loop: the
     * ghost follows the pointer without re-rendering React on each event.
     */
    point: DragPoint | null;

    startDrag: (path: string, folder: boolean) => void;

    move: (point: DragPoint | null) => void;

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

    draggingFolder: false,

    target: null,

    point: null,

    startDrag: (path, folder) =>
        set({ draggingPath: path, draggingFolder: folder, target: null, point: null }),

    move: (point) => set({ point }),

    hover: (target) => set({ target }),

    endDrag: () => set({ draggingPath: null, draggingFolder: false, target: null, point: null }),
}));
