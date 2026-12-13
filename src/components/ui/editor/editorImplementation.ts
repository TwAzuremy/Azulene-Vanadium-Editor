/**
 * Contract between {@link AveEditor} and the editor session.
 *
 * The session owns documents; the mounted implementation owns one CodeMirror
 * view. Both sides talk through this handle so tab switching never needs to
 * know which editor library is mounted.
 */

export type AveEditorKind = "codemirror";

/** Opaque reference to one cached editor state. */
export type EditorSlot = { kind: "codemirror"; path: string };

/** Scroll position of the editor's outer scrolling container. */
export type ScrollPosition = { top: number; left: number };

/** Cursor position, with 1-based column like an editor status bar. */
export type CursorPosition = { line: number; column: number };

/**
 * Immutable view of the document text at save time.
 *
 * Created in O(1) from the CodeMirror `Text` rope; `forEachChunk` walks it
 * without ever materializing the whole string, which is what keeps a 50 MiB
 * save from allocating 100 MiB of UTF-16 in one go.
 */
export type DocumentSnapshot = {
    /** Document version the snapshot was taken at. */
    version: number;

    /** Length in UTF-16 code units. */
    length: number;

    /**
     * Calls `fn` for consecutive text chunks of roughly `chunkChars` UTF-16
     * code units. `offsetBytes` is the UTF-8 byte offset of the chunk in the
     * untransformed text; the save encoder recomputes offsets for its own
     * encoding and EOL conversion.
     */
    forEachChunk: (chunkChars: number, fn: (text: string, offsetBytes: number) => void) => void;
};

/** Options for {@link AveEditorHandle.createSlot}. */
export type SlotOptions = {
    /** Make the state non-editable (tier C, read-only files). */
    readOnly?: boolean;

    /** `false` disables line wrapping (long lines, tier C). */
    wrap?: boolean;

    /** `false` mounts the minimal extension set used for tier C. */
    full?: boolean;

    /**
     * Indentation unit of the file, detected when it is loaded. Tab-indented
     * files keep tabs so pressing Tab or auto-indenting never mixes styles;
     * everything else uses four spaces.
     */
    indent?: "tabs" | "spaces";
};

export type AveEditorHandle = {
    /** Whole text of the active document. */
    getText: () => string;

    /**
     * Text covered by the current selection, with multiple ranges joined by
     * newlines. Empty when nothing is selected.
     */
    getSelectionText: () => string;

    /**
     * Replaces every selection range with `text`; `""` deletes them.
     * Returns `false` for a read-only document, where nothing is changed.
     */
    replaceSelection: (text: string) => boolean;

    /** `false` for read-only documents (tier C), where editing must not start. */
    isEditable: () => boolean;

    /** Replaces the whole text; used when reloading from disk. */
    replaceAll: (text: string) => void;

    /** Captures the active document for saving. */
    snapshot: () => DocumentSnapshot;

    /** Captures a cached document by path, even when it is not active. */
    snapshotOf: (path: string) => DocumentSnapshot | null;

    /** Creates a cached state for `path` without switching to it. */
    createSlot: (path: string, text: string, options?: SlotOptions) => EditorSlot;

    /** Switches the view to a cached state and restores its scroll. */
    activate: (slot: EditorSlot) => void;

    /** Stores the active state and scroll in the cache; returns its slot. */
    capture: () => EditorSlot | null;

    /** Drops the cached state of `path` (tab closed). */
    releaseSlot: (path: string) => void;

    /** Moves a cached state to a new path (file renamed). */
    renameSlot: (from: string, to: string) => void;

    getScroll: () => ScrollPosition;

    setScroll: (scroll: ScrollPosition) => void;

    /**
     * Places the caret, clamped to the document, and scrolls it into view.
     * Used when a workspace session restores the caret of a file.
     */
    setCursor: (cursor: CursorPosition) => void;

    focus: () => void;

    /** Opens the find/replace panel and focuses its search field. */
    openFind: () => void;

    /** Closes the find/replace panel and returns focus to the editor. */
    closeFind: () => void;

    /** Whether the find/replace panel is currently open. */
    isFindOpen: () => boolean;

    getCursor: () => CursorPosition | null;

    isFocused: () => boolean;

    /** Drops the least recently used slots beyond the cache budget. */
    trimCache: (maxCount: number, maxBytes: number) => void;
};

/** Callbacks the mount needs; all paths are absolute. */
export type AveEditorImplementationOptions = {
    /** Text the first slot starts from. */
    initialValue: string;

    /**
     * Called after every document change with the path that changed. The
     * session bumps the runtime version there and schedules the autosave.
     */
    onVersion: (path: string) => void;
};

export type AveEditorImplementation = AveEditorHandle & {
    destroy: () => void;
};

/** Mounts one implementation in `host`. */
export type AveEditorMount = (
    host: HTMLElement,
    options: AveEditorImplementationOptions,
) => AveEditorImplementation;

/** Registry keyed by {@link AveEditorKind}. */
export const AVE_EDITOR_IMPLEMENTATIONS: Record<AveEditorKind, AveEditorMount> = {} as Record<
    AveEditorKind,
    AveEditorMount
>;
