/** A file or folder entry, as returned by the backend. */
export interface FileEntry {
    /** Name with extension, no path separators. */
    name: string;

    /** Folders always report a size of `0`. */
    isFolder: boolean;

    /**
     * Whether the platform hides the entry: the Windows hidden attribute, or a
     * name that starts with a dot on the platforms where that means hidden.
     */
    isHidden: boolean;

    /** Extension without the dot; empty for folders and extension-less files. */
    ext: string;

    /** Absolute path. */
    path: string;

    /** Size in bytes; `0` for folders. */
    size: number;
}

/**
 * File paths on the system clipboard. A non-file clipboard yields an empty
 * `paths`, so paste can stay disabled without knowing the clipboard's kind.
 */
export interface ClipboardFiles {
    /** Absolute paths; empty for text, images or an empty clipboard. */
    paths: string[];

    /** `true` for a cut, `false` for a copy, following the system's drop effect. */
    cut: boolean;
}

/** Result of pasting clipboard entries. */
export interface PasteResult {
    /** Absolute paths of the created entries, in source order. */
    paths: string[];

    /** Directories whose listings changed, for refreshing the explorer. */
    folders: string[];
}

/** What a paste would conflict with; nothing has been written yet. */
export interface PastePlan {
    /** Folder the entries would be pasted into. */
    destination: string;

    /** Existing paths that would be replaced; a merged folder lists its contents. */
    conflicts: string[];
}

/** What a drag-and-drop move would do; nothing has been written yet. */
export interface MovePlan {
    /** Where the dragged entry would end up. */
    target: string;

    /** Existing files that would be replaced; same-name folders merge instead. */
    conflicts: string[];
}

/** Result of moving an entry. */
export interface MoveResult {
    /** Absolute path of the moved entry. */
    target: string;

    /** Directories whose listings changed, for refreshing the explorer. */
    folders: string[];
}

/** Payload of the backend's debounced `fs-changed` event. */
export interface FsChanged {
    /** Parent folders of the changed entries, deduplicated. */
    folders: string[];

    /** `true` when the watcher lost changes and callers must re-list everything. */
    full: boolean;
}
