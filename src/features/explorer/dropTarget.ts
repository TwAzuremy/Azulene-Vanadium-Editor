/**
 * Hit testing for the file list's drop targets.
 *
 * Both drag paths need the same answer — the pointer drag the list implements
 * itself, and the native drop the webview reports — so the lookup lives here
 * instead of in either of them. A point in the viewport maps to the row under
 * it, or to the blank surface that stands for the workspace root; everything
 * else (the scrollbar rail, the header, a row with no entry behind it) is not a
 * drop target at all.
 */

import { parentFolder } from "./pathUtils.ts";

/** A row, which carries its entry's absolute path in `data-key`. */
const ROW_SELECTOR = ".ave-file-list__row";

/** The surface the rows are laid out on; below them it is the workspace root. */
const INNER_SELECTOR = ".ave-file-list__inner";

/** Class of the draft row: a new entry that does not exist on disk yet. */
const DRAFT_CLASS = "ave-file-list__row--draft";

/** What sits under a point: an entry's row, or the root's blank area. */
export type DropTarget = { kind: "row"; path: string; isFolder: boolean } | { kind: "root" };

/**
 * Resolves a viewport point to the drop target under it.
 *
 * The point is in CSS pixels, which is what `elementFromPoint` and pointer
 * events use; the native drop position has to be divided by the device pixel
 * ratio before it gets here.
 *
 * A row is always returned as itself, even when it is a file: dropping onto a
 * file means "its folder", which {@link destinationOf} resolves. Returning the
 * row keeps the highlight on the row the pointer is actually over.
 *
 * @param clientX Horizontal position in CSS pixels, relative to the viewport.
 * @param clientY Vertical position in CSS pixels, relative to the viewport.
 */
export function dropTargetAt(clientX: number, clientY: number): DropTarget | null {
    const element = document.elementFromPoint(clientX, clientY);

    if (element === null) return null;

    const row = element.closest(ROW_SELECTOR);

    if (row !== null) {
        const path = row.getAttribute("data-key");

        // A draft is a name being typed, not an entry: it cannot be a
        // destination, and the workspace root would be wrong to assume as well.
        if (path === null || path.length === 0 || row.classList.contains(DRAFT_CLASS)) return null;

        return { kind: "row", path, isFolder: row.getAttribute("data-folder") === "true" };
    }

    return element.closest(INNER_SELECTOR) === null ? null : { kind: "root" };
}

/**
 * Folder a drop on `target` writes into, or `null` when there is none.
 *
 * A folder holds the entries itself; a file cannot, so a file's row resolves to
 * the folder that contains it — the same rule the context menu uses for paste
 * and creation.
 *
 * @param target Target resolved by {@link dropTargetAt}.
 * @param rootPath Absolute path of the workspace root, or `null` without one.
 */
export function destinationOf(target: DropTarget, rootPath: string | null): string | null {
    if (target.kind === "root") return rootPath;

    return target.isFolder ? target.path : parentFolder(target.path);
}
