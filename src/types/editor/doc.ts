import type { Encoding, Eol, FileMeta, FileStat } from "@/bindings.ts";

/**
 * Lifecycle of an open document.
 *
 * `opening` covers `stat_file`; `loading` covers the byte transfer and decode;
 * `saving` is used while an autosave write is in flight. A document may stay
 * `ready` while its save state is `pending` — the phase describes the buffer,
 * the save state describes the disk.
 */
export type DocPhase = "opening" | "loading" | "ready" | "saving" | "error";

/**
 * Where the document stands relative to the file on disk.
 *
 * `clean` means `runtime.version === savedVersion`; the tab hides its dirty
 * marker. `conflict` is sticky until the user overwrites, reloads or saves as —
 * the scheduler stops retrying on its own.
 */
export type SaveState = "clean" | "pending" | "writing" | "failed" | "conflict";

/**
 * Editor strategy for a document, derived from its size.
 *
 * `editor` covers A/B (and C after an explicit unlock); `large` is the windowed
 * read-only viewer.
 */
export type DocMode = "editor" | "large";

/**
 * Metadata of one open document.
 *
 * This is the serializable half of the document model: it lives in
 * {@link useDocStore} so tabs, the footer and the banner can subscribe to it.
 * The text and the CodeMirror state stay out of the store — they are large and
 * mutate at keystroke rate; {@link DocRuntime} keeps them.
 */
export type DocMeta = {
    /** Absolute path; also the document's stable identifier. */
    path: string;

    /** File name shown in the tab and the breadcrumb. */
    name: string;

    size: number;
    mtimeMs: number | null;
    encoding: Encoding;
    /** Canonical detected encoding name, including encodings outside the list. */
    encodingLabel: string;
    eol: Eol;
    hasBom: boolean;

    /** How the document is displayed. */
    mode: DocMode;

    /** `true` when edits must not reach the disk. */
    readOnly: boolean;

    phase: DocPhase;
    saveState: SaveState;

    /**
     * Runtime version that was last written to disk. `runtime.version` above
     * this value means there are unsaved edits.
     */
    savedVersion: number;

    /**
     * Stat of the file the buffer was read from. This — not the size of the
     * text — is what `save_begin` uses for its conflict check.
     */
    baseStat: FileStat;

    /** Wall-clock time of the last successful commit, for the footer. */
    lastSavedAt: number | null;

    /** User-facing error after a failed open or save. */
    error: string | null;
};

/** Maps a probed {@link FileMeta} to the initial document metadata. */
export function metaFromProbe(
    path: string,
    name: string,
    stat: FileMeta,
    mode: DocMode,
    readOnly: boolean,
): DocMeta {
    return {
        path,
        name,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        encoding: stat.encoding,
        encodingLabel: stat.encodingLabel,
        eol: stat.eol,
        hasBom: stat.hasBom,
        mode,
        readOnly,
        phase: "loading",
        saveState: "clean",
        savedVersion: 0,
        baseStat: { size: stat.size, mtimeMs: stat.mtimeMs, exists: true },
        lastSavedAt: null,
        error: null,
    };
}
