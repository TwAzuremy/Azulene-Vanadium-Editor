import type { FileEntry } from "@/types/explorer/fs.ts";
import type { FolderState, VisibleNode } from "@/types/explorer/workspace.ts";

/**
 * Flattens the expanded tree into the linear list the virtualizer renders.
 *
 * The tree is not made of nested DOM containers: every visible entry gets one
 * row, and only the rows reported by the virtualizer are mounted. Order and
 * indentation are derived from the depth passed down during this walk.
 */
export function flattenTree(
    entries: FileEntry[],
    folders: Map<string, FolderState>,
    depth = 0,
    rows: VisibleNode[] = [],
    isVisible: (entry: FileEntry) => boolean = () => true,
): VisibleNode[] {
    for (const entry of entries) {
        // A filtered-out folder hides its whole subtree: its children are not
        // reachable through the row that would expand it.
        if (!isVisible(entry)) continue;

        rows.push({ node: entry, depth });

        if (!entry.isFolder) continue;

        const state = folders.get(entry.path);
        if (state?.expanded && state.children) {
            flattenTree(state.children, folders, depth + 1, rows, isVisible);
        }
    }

    return rows;
}
