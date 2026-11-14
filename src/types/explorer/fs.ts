/**
 * A filesystem entry describing basic metadata for a file or folder.
 *
 * @example
 * const entry: FileEntry = {
 *   name: 'vite.config.ts',
 *   isFolder: false,
 *   ext: 'ts',
 *   path: '/Users/me/project/vite.config.ts',
 *   size: 1024,
 * };
 */
export interface FileEntry {
    /** Full name including extension, e.g. `vite.config.ts`; no path separators */
    name: string;

    /** Whether this is a folder; {@link size} is always `0` when `true` */
    isFolder: boolean;

    /** Extension without the leading dot, e.g. `ts`; empty string for folders or extension-less files */
    ext: string;

    /** Absolute path, e.g. `/Users/me/project/vite.config.ts` */
    path: string;

    /** Size in bytes; `0` for folders */
    size: number;
}

/**
 * File paths held by the system clipboard.
 *
 * Mirrors the Rust `ClipboardFiles` struct. Reads return an empty `paths` for a
 * clipboard that holds text or an image instead of files, so a paste can be
 * disabled without distinguishing the clipboard's kind.
 */
export interface ClipboardFiles {
    /** Absolute paths of the copied or cut entries; empty for a non-file clipboard. */
    paths: string[];

    /**
     * Whether the entries were cut (`true`) or copied (`false`).
     *
     * Windows encodes this as the `Preferred DropEffect` clipboard format, which
     * is also what Explorer writes when the user cuts files there, so the flag
     * reflects the whole system, not just cuts made in this app.
     */
    cut: boolean;
}

/**
 * Result of pasting clipboard entries into a folder.
 *
 * Mirrors the Rust `PasteResult` struct.
 */
export interface PasteResult {
    /** Absolute paths of the entries that were created, in source order. */
    paths: string[];

    /**
     * Directories whose listings changed: the destination plus the parent of
     * every source (a cut removes from there). Used to refresh the explorer.
     */
    folders: string[];
}

/**
 * What a paste would collide with, so the caller can ask about overwriting
 * before anything is written.
 *
 * Mirrors the Rust `PastePlan` struct.
 */
export interface PastePlan {
    /** Absolute path of the folder the entries would be pasted into. */
    destination: string;

    /**
     * Destination entries that already exist, in clipboard order; empty when
     * nothing collides.
     *
     * A whole entry is listed, not the files inside it: a folder pasted over a
     * folder of the same name merges into it, so only the names that clash are
     * replaced. Pasting an entry into the folder it already sits in is a no-op
     * and is not reported.
     */
    conflicts: string[];
}

/**
 * What a drag-and-drop move would do, so the caller can ask about conflicts
 * before anything is written.
 *
 * Mirrors the Rust `MovePlan` struct.
 */
export interface MovePlan {
    /** Absolute path the dragged entry would end up at. */
    target: string;

    /**
     * Existing files the move would replace; empty when nothing collides.
     *
     * A folder dropped onto a folder of the same name merges, so only the names
     * inside it can appear here. A file/folder type clash is an error instead.
     */
    conflicts: string[];
}

/**
 * Result of moving an entry.
 *
 * Mirrors the Rust `MoveResult` struct.
 */
export interface MoveResult {
    /** Absolute path of the moved entry after the move. */
    target: string;

    /**
     * Directories whose listings changed: the destination plus the source's
     * parent. Used to refresh the explorer.
     */
    folders: string[];
}

/**
 * Payload of the backend's `fs-changed` event.
 *
 * Emitted while a workspace is watched, with the parent folders of entries
 * that changed on disk (created, removed, renamed or written). Bursts are
 * debounced by the backend, so one event describes a whole batch.
 */
export interface FsChanged {
    /** Parent folders of the changed entries, deduplicated. */
    folders: string[];

    /**
     * Whether the watcher could not name the affected folders.
     *
     * Set when its change buffer overflowed, the read failed or the watched
     * root disappeared: the reported changes were lost, so the explorer has to
     * re-list everything instead of trusting {@link folders}.
     */
    full: boolean;
}
