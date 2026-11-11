/**
 * Path maths for the breadcrumb: normalising separators, splitting a path into
 * segments and building the list the component renders.
 *
 * Everything here is pure and free of React, so the rules that decide what the
 * path looks like can be reasoned about (and tested) on their own.
 */

/** One segment of the rendered path. */
export type BreadcrumbSegment = {
    /** Folder or file name shown to the user. */
    name: string;

    /**
     * Absolute path of that folder or file, used to list it when clicked.
     * Separators are unified to `/` so every segment can be compared and
     * joined the same way, whatever platform the path came from.
     */
    path: string;
};

/** The part of a workspace the breadcrumb needs; both store entries satisfy it. */
export type BreadcrumbWorkspace = {
    name: string;
    path: string;
};

/**
 * Unifies separators so Windows (`C:\a\b`) and POSIX (`/a/b`) paths can share
 * the same comparison and splitting code, and drops a trailing separator so a
 * root and a file inside it cannot disagree about their prefix.
 */
export function normalizePath(path: string): string {
    const unified = path.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
    return unified.length > 1 ? unified.replace(/\/$/, "") : unified;
}

/** Splits a normalized path into its segments (`C:/a/b` → `["C:", "a", "b"]`). */
export function pathSegments(path: string): string[] {
    return path.split("/").filter(Boolean);
}

/** Label of a folder while the user browses it: its last path segment. */
export function pathName(path: string): string {
    const segments = pathSegments(normalizePath(path));
    return segments[segments.length - 1] ?? path;
}

/**
 * Builds the visible path from the workspace root to the active file.
 *
 * - no workspace and no file → no path, so the component renders nothing;
 * - workspace, no file → just the workspace folder;
 * - file inside the workspace → the workspace name, then one segment per
 *   folder, ending with the file;
 * - file outside the workspace (or no workspace at all) → its parent folder,
 *   then the file, so the path never starts with a folder that is not on
 *   screen.
 *
 * Containment is checked case-insensitively and on a segment boundary:
 * `C:\work` must not claim `C:\workspace\a.ts` as its own.
 */
export function buildBreadcrumbItems(
    workspace: BreadcrumbWorkspace | null,
    file: BreadcrumbSegment | null,
): BreadcrumbSegment[] {
    if (workspace !== null && file !== null) {
        const root = normalizePath(workspace.path);
        const filePath = normalizePath(file.path);
        const prefix = root.endsWith("/") ? root : `${root}/`;
        const inside =
            filePath.toLowerCase() === root.toLowerCase() ||
            filePath.toLowerCase().startsWith(prefix.toLowerCase());

        if (inside) {
            const items: BreadcrumbSegment[] = [{ name: workspace.name, path: root }];
            let current = root;

            for (const segment of pathSegments(filePath.slice(prefix.length))) {
                current = current.endsWith("/") ? `${current}${segment}` : `${current}/${segment}`;
                items.push({ name: segment, path: current });
            }

            return items;
        }
    }

    if (workspace !== null && file === null) {
        return [{ name: workspace.name, path: normalizePath(workspace.path) }];
    }

    if (file !== null) {
        const filePath = normalizePath(file.path);
        const segments = pathSegments(filePath);
        const name = segments[segments.length - 1] ?? file.name;
        const items: BreadcrumbSegment[] = [];

        // A file at a drive or filesystem root has no parent folder to name.
        if (segments.length > 1) {
            items.push({
                name: segments[segments.length - 2],
                path: filePath.slice(0, filePath.length - name.length - 1),
            });
        }

        items.push({ name, path: filePath });
        return items;
    }

    return [];
}
