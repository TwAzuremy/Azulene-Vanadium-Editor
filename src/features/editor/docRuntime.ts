/**
 * Mutable, non-reactive state of open documents.
 *
 * The text and the editor slot are too large and too hot for zustand; this
 * module-level map is read and written directly by the editor session. Each
 * document owns exactly one entry while it is open.
 */
export type DocRuntime = {
    /** Incremented on every edit transaction; compared with `savedVersion`. */
    version: number;

    /** Cached CodeMirror state for this document, or `null` when evicted. */
    slot: { kind: "codemirror"; path: string } | null;

    /** Last known text, used to mount a slot after a cold or warm switch. */
    text: string;

    /** Outer scroll position captured when the document was last switched away. */
    scroll: { top: number; left: number } | null;

    /** Bytes per decoded UTF-16 code unit (1, 2, or 4), for cache estimates. */
    unitBytes: number;

    /** Estimated UTF-8 size of `text`, for the cache budget. */
    bytes: number;

    /** Monotonic clock of the last activation, for LRU eviction. */
    usedAt: number;
};

const runtimes = new Map<string, DocRuntime>();

/** Returns the runtime for `path`, creating an empty one when needed. */
export function getRuntime(path: string): DocRuntime {
    const existing = runtimes.get(path);
    if (existing !== undefined) return existing;

    const runtime: DocRuntime = {
        version: 0,
        slot: null,
        text: "",
        scroll: null,
        unitBytes: 1,
        bytes: 0,
        usedAt: Date.now(),
    };

    runtimes.set(path, runtime);
    return runtime;
}

/** Returns the runtime without creating one. */
export function peekRuntime(path: string): DocRuntime | undefined {
    return runtimes.get(path);
}

/**
 * Moves a cached runtime to a new path after a rename.
 *
 * The version, text and saved scroll all belong to the same buffer, so they
 * follow the file instead of being rebuilt from disk.
 */
export function renameRuntime(from: string, to: string): void {
    const runtime = runtimes.get(from);
    if (runtime === undefined) return;

    runtimes.delete(from);
    runtime.slot = runtime.slot === null ? null : { ...runtime.slot, path: to };
    runtimes.set(to, runtime);
}

/** Replaces the document text and bumps its version. */
export function setRuntimeText(path: string, text: string, unitBytes: number): DocRuntime {
    const runtime = getRuntime(path);
    runtime.text = text;
    runtime.unitBytes = unitBytes;
    runtime.bytes = text.length * unitBytes;
    runtime.version += 1;
    runtime.usedAt = Date.now();
    return runtime;
}

/** Marks the document as edited; returns the new version. */
export function bumpVersion(path: string): number {
    const runtime = getRuntime(path);
    runtime.version += 1;
    runtime.usedAt = Date.now();
    return runtime.version;
}

/** Stores the scroll position captured when switching away. */
export function setRuntimeScroll(path: string, scroll: { top: number; left: number }): void {
    getRuntime(path).scroll = scroll;
}

/** Drops the runtime entirely; the editor slot must be released first. */
export function forgetRuntime(path: string): void {
    runtimes.delete(path);
}

/** Every path with a runtime, for cache eviction. */
export function runtimeEntries(): [string, DocRuntime][] {
    return [...runtimes.entries()];
}

/** Total estimated bytes held by cached texts. */
export function cachedBytes(): number {
    let total = 0;
    for (const runtime of runtimes.values()) total += runtime.bytes;
    return total;
}
