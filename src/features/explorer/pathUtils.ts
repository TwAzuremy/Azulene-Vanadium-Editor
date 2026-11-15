/**
 * Small path helpers for the explorer's absolute Windows paths.
 *
 * Separators arrive as backslashes from `list_dir` and as forward slashes from
 * a POSIX build, so comparisons normalise the separator instead of assuming
 * one. Comparisons are case-insensitive because Windows paths are.
 *
 * One path can even mix both styles: the breadcrumb normalises its segments to
 * `/` before listing them, and the backend appends each child name with the
 * platform separator. Comparing raw strings would treat that file as a
 * different entry, so every helper here compares the normalised form.
 */

/**
 * Unifies separators so Windows (`C:\a\b`) and POSIX (`/a/b`) paths share one
 * form, collapses repeated separators, and drops a trailing one — except for
 * the POSIX root, which would otherwise become empty.
 */
export function normalizePath(path: string): string {
    const unified = path.replace(/\\/g, "/").replace(/\/{2,}/g, "/");

    return unified.length > 1 ? unified.replace(/\/$/, "") : unified;
}

/** Directory that contains `path`; `path` itself when it has no parent. */
export function parentFolder(path: string): string {
    const index = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));

    if (index <= 0) return path;

    const parent = path.slice(0, index);

    // `C:` alone is a drive-relative path, not the drive root.
    return /^[a-zA-Z]:$/.test(parent) ? `${parent}\\` : parent;
}

/**
 * Comparison form of a path: one separator style, lower case and no trailing
 * separator, so `C:\a\b`, `c:/a/b/` and `C:/a\b` all compare equal.
 *
 * A drive root becomes `c:`; {@link isPathInside} appends its own separator
 * before matching prefixes, so that short form stays unambiguous.
 */
function comparisonKey(path: string): string {
    return normalizePath(path).toLowerCase().replace(/\/+$/, "");
}

/** Whether both paths name the same entry, whatever their separators or case. */
export function isSamePath(a: string, b: string): boolean {
    return comparisonKey(a) === comparisonKey(b);
}

/**
 * Stable key for map and set lookups by path identity; equal to
 * {@link comparisonKey}, exposed for callers that need a map key.
 */
export function pathKey(path: string): string {
    return comparisonKey(path);
}

/** Whether `path` sits inside the directory `folder`, at any depth. */
export function isPathInside(path: string, folder: string): boolean {
    return comparisonKey(path).startsWith(`${comparisonKey(folder)}/`);
}

/**
 * Rewrites `path` when it is `from` or sits inside it, so tabs follow a renamed
 * folder. Returns `path` unchanged otherwise.
 *
 * The renamed entry itself is matched through {@link isSamePath}, not string
 * equality: a tab opened from the breadcrumb carries a mixed-separator path,
 * and the raw strings would not compare equal to the explorer's entry path.
 */
export function rebasePath(path: string, from: string, to: string): string {
    if (isSamePath(path, from)) return to;

    return isPathInside(path, from) ? `${to}${path.slice(from.length)}` : path;
}

/**
 * Whether dragging `source` into the folder `destination` is a meaningful move.
 *
 * Three cases are rejected so the drop target never highlights for an operation
 * that cannot happen or would do nothing: dropping an entry onto itself, into
 * its own subtree (the backend refuses that as well), and into the folder it
 * already lives in.
 */
export function canMoveEntry(source: string, destination: string): boolean {
    if (isSamePath(destination, source)) return false;
    if (isPathInside(destination, source)) return false;

    return !isSamePath(destination, parentFolder(source));
}
