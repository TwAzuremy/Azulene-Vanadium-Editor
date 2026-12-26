import { listen } from "@tauri-apps/api/event";
import i18n from "i18next";
import { ioApi } from "@/api/io.ts";
import { useConfigStore } from "@/stores/config.ts";
import { useCaretStore } from "@/stores/caret.ts";
import { useDocStore } from "@/stores/doc.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { useCloseGuardStore } from "@/stores/closeGuard.ts";
import { isPathInside, isSamePath, rebasePath } from "@features/explorer/pathUtils.ts";
import {
    getRuntime,
    bumpVersion,
    forgetRuntime,
    peekRuntime,
    renameRuntime,
    runtimeEntries,
    setRuntimeText,
    setRuntimeScroll,
} from "./docRuntime.ts";
import { decideTier, refineForLongestLine } from "./tiers.ts";
import {
    canonicalEncodingLabel,
    decodeFile,
    detectIndentStyle,
    longestLine,
    normalizeEol,
} from "./codec.ts";
import { saveDocument, type SaveOutcome } from "@features/autosave/saveDocument.ts";
import type { DocMeta } from "@type/editor/doc.ts";
import type { FsChanged } from "@type/explorer/fs.ts";
import type { EditorConfig, Encoding, Eol } from "@/bindings.ts";
import type {
    AveEditorHandle,
    CursorPosition,
    DocumentSnapshot,
    SlotOptions,
} from "@ui/editor/editorImplementation.ts";
import { log } from "@/log/log.ts";

type TimerEntry = {
    debounce: ReturnType<typeof setTimeout> | null;
    maxWait: ReturnType<typeof setTimeout> | null;
    retry: ReturnType<typeof setTimeout> | null;
};

let handle: AveEditorHandle | null = null;
let activePath: string | null = null;

/**
 * Path whose activation should take keyboard focus, if any.
 *
 * Set when the user opens or switches to a document; consumed by
 * {@link focusActiveDocument} once that document is ready. Cleared on any
 * `focusin` outside the editor so a slow load cannot steal focus from a field
 * the user has already moved on to.
 */
let pendingFocusPath: string | null = null;

if (typeof window !== "undefined") {
    window.addEventListener(
        "focusin",
        () => {
            pendingFocusPath = null;
        },
        true,
    );
}

const slotOptions = new Map<string, SlotOptions>();
const timers = new Map<string, TimerEntry>();
const loading = new Map<string, Promise<void>>();

/**
 * Carets restored from a workspace session, keyed by path.
 *
 * Applied when the document activates and dropped afterwards: a tab that is
 * restored in the background keeps its caret until the user opens it, even if
 * it is not the workspace's active tab.
 */
const pendingCarets = new Map<string, CursorPosition>();

/**
 * Consecutive failed writes per path.
 *
 * Kept outside {@link timers} because clearing a timer entry would otherwise
 * reset the count and retry a doomed write forever.
 */
const saveAttempts = new Map<string, number>();

/**
 * Caps simultaneous file reads.
 *
 * Opening a folder's worth of tabs at once would otherwise issue one raw read
 * per tab; the gate keeps peak memory to `editor.openConcurrency` buffers.
 */
let openSlots = 0;
const openWaiters: Array<() => void> = [];

function acquireOpenSlot(): Promise<void> {
    const limit = config().openConcurrency ?? 2;

    if (openSlots < limit) {
        openSlots += 1;
        return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
        openWaiters.push(() => {
            openSlots += 1;
            resolve();
        });
    });
}

function releaseOpenSlot(): void {
    openSlots = Math.max(0, openSlots - 1);
    openWaiters.shift()?.();
}

function config(): EditorConfig {
    return useConfigStore.getState().config?.editor ?? {};
}

function autosaveEnabled(): boolean {
    return config().autosaveEnabled !== false;
}

function isWindowActive(): boolean {
    return (
        typeof document === "undefined" ||
        (document.visibilityState === "visible" && document.hasFocus())
    );
}

function docs(): Record<string, DocMeta> {
    return useDocStore.getState().docs;
}

function patch(path: string, next: Partial<DocMeta>): void {
    useDocStore.getState().patch(path, next);
}

function isDirty(path: string): boolean {
    const meta = docs()[path];
    const runtime = peekRuntime(path);
    return meta !== undefined && runtime !== undefined && runtime.version > meta.savedVersion;
}

/** Registers the mounted editor and activates a document that was waiting for it. */
export function attachEditorHandle(next: AveEditorHandle | null): void {
    handle = next;

    // The caret readout belongs to the editor that just went away.
    if (next === null) useCaretStore.getState().setCaret(null);

    // Slots are opaque handles into the implementation that created them; a
    // remount (large tab -> editor tab) destroyed the old cache, so every
    // cached state must be recreated on demand even though the text survives.
    for (const [, runtime] of runtimeEntries()) runtime.slot = null;

    if (activePath !== null) activateNow(activePath);
}

/** Registers a caret to apply once `path` becomes active. */
export function restoreCursor(path: string, cursor: CursorPosition): void {
    pendingCarets.set(path, cursor);
}

/** Called from the tab effect: flushes the previous document, then shows `path`. */
export function setActiveDocument(path: string | null, name?: string): void {
    if (path === activePath) {
        if (path !== null) void ensureDocument(path, name);
        return;
    }

    if (activePath !== null && handle !== null) {
        const previous = activePath;

        // Capture before the view switches: after `activate` the snapshot would
        // describe the new document. The scroll offset belongs to the outer
        // scroll container, so it has to be taken from the implementation too.
        const slot = handle.capture();
        const previousRuntime = peekRuntime(previous);

        if (slot !== null && previousRuntime !== undefined) {
            previousRuntime.slot = slot;
            setRuntimeScroll(previous, handle.getScroll());
        }

        const snapshot = handle.snapshotOf(previous);
        if (snapshot !== null && isDirty(previous) && autosaveEnabled()) {
            void persistSnapshot(previous, snapshot);
        }
    }

    activePath = path;

    // The click that chooses a tab leaves focus on the tab strip; remember that
    // this activation owns the focus request so it can be applied once the
    // document is ready (see `focusActiveDocument`).
    pendingFocusPath = path;

    if (path !== null) void ensureDocument(path, name);

    // The newly focused tab gets one sync now; tabs that lost focus are left
    // untouched until they are activated again.
    if (path !== null && isWindowActive()) void checkExternal();
}

/** Bumps the version and schedules an autosave after an edit. */
export function noteEdit(path: string): void {
    bumpVersion(path);

    const meta = docs()[path];
    if (meta === undefined) return;

    // A conflict is resolved explicitly by the banner (reload or overwrite).
    // Editing while it is shown must not downgrade it to `pending`, because
    // that would let the next autosave silently cover the disk changes.
    if (meta.saveState === "conflict") return;

    if (meta.saveState !== "writing") {
        patch(path, { saveState: "pending" });
    }

    schedule(path);
}

/**
 * Changes the line ending used when the document is next written.
 *
 * The editor always holds LF, so changing the target EOL does not touch the
 * text buffer. It still marks the document dirty: the file on disk is only
 * rewritten with the new endings when it is next saved.
 */
export function setDocumentEol(path: string, eol: Exclude<Eol, "mixed">): void {
    const meta = docs()[path];
    if (meta === undefined || meta.phase !== "ready" || meta.mode !== "editor" || meta.readOnly)
        return;
    if (meta.eol === eol) return;

    patch(path, { eol });
    noteEdit(path);
}

/**
 * Changes the encoding used when the document is next written.
 *
 * The in-memory text is already decoded as JS strings, so switching the target
 * encoding only changes the on-disk form. The UTF variants keep their BOM
 * convention; legacy and ASCII encodings never write a BOM.
 */
export function setDocumentEncoding(
    path: string,
    encoding: Exclude<Encoding, "other" | "unknown">,
): void {
    const meta = docs()[path];
    if (meta === undefined || meta.phase !== "ready" || meta.mode !== "editor" || meta.readOnly)
        return;
    if (meta.encoding === encoding) return;

    const hasBom =
        encoding === "utf8Bom" ||
        encoding === "utf16Le" ||
        encoding === "utf16Be" ||
        encoding === "utf32Le" ||
        encoding === "utf32Be";

    patch(path, {
        encoding,
        encodingLabel: canonicalEncodingLabel(encoding),
        hasBom,
    });
    noteEdit(path);
}

function schedule(path: string): void {
    const settings = config();
    if (settings.autosaveEnabled === false) return;

    const meta = docs()[path];
    if (meta === undefined || meta.readOnly || meta.mode !== "editor") return;

    const debounceMs = settings.autosaveDebounceMs ?? 1000;
    const maxWaitMs = settings.autosaveMaxWaitMs ?? 2000;

    const entry = timers.get(path) ?? {
        debounce: null,
        maxWait: null,
        retry: null,
    };

    const run = () => {
        if (!autosaveEnabled()) {
            clearTimers(path);
            return;
        }
        void requestSave(path);
    };

    if (entry.debounce !== null) clearTimeout(entry.debounce);
    if (entry.retry !== null) {
        clearTimeout(entry.retry);
        entry.retry = null;
    }

    entry.debounce = setTimeout(() => {
        entry.debounce = null;
        run();
    }, debounceMs);

    if (entry.maxWait === null) {
        entry.maxWait = setTimeout(
            () => {
                entry.maxWait = null;
                run();
            },
            Math.max(maxWaitMs, debounceMs + 500),
        );
    }

    timers.set(path, entry);
}

function clearTimers(path: string): void {
    const entry = timers.get(path);
    if (entry === undefined) return;

    if (entry.debounce !== null) clearTimeout(entry.debounce);
    if (entry.maxWait !== null) clearTimeout(entry.maxWait);
    if (entry.retry !== null) clearTimeout(entry.retry);

    timers.delete(path);
}

/** Saves `path` now, using its cached state; safe for inactive documents. */
export async function requestSave(path: string, retrying = false): Promise<SaveOutcome> {
    clearTimers(path);

    // A manual save (Ctrl+S, banner button, close) gets a fresh budget; only
    // the scheduler's own retries count against the three-strike limit.
    if (!retrying) saveAttempts.delete(path);

    const meta = docs()[path];
    if (meta === undefined || meta.readOnly || meta.mode !== "editor") return "skipped";
    if (handle === null) return "skipped";

    // A write already owns this document; saving now would be skipped by the
    // writer and never retried, so wait for it instead.
    if (meta.saveState === "writing") {
        for (let attempt = 0; attempt < 50; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));

            const current = docs()[path];
            if (current === undefined || current.saveState !== "writing") break;
        }
    }

    const latest = docs()[path];
    if (latest === undefined) return "skipped";
    if (!isDirty(path) && latest.saveState === "clean") return "clean";

    const snapshot = handle.snapshotOf(path);
    if (snapshot === null) return "skipped";

    return persistSnapshot(path, snapshot);
}

async function persistSnapshot(path: string, snapshot: DocumentSnapshot): Promise<SaveOutcome> {
    const outcome = await saveDocument(path, { snapshot });

    // A conflict is a durable document state, not a prompt. The document stays
    // in `conflict` and the banner offers reload/overwrite when it is active.
    if (outcome === "conflict") return outcome;

    if (outcome === "saved" || outcome === "clean") {
        saveAttempts.delete(path);

        // Edits landed while the write was in flight; go around again without
        // waiting for the debounce, so the tab does not sit dirty.
        const meta = docs()[path];
        const runtime = peekRuntime(path);
        if (
            autosaveEnabled() &&
            meta !== undefined &&
            runtime !== undefined &&
            runtime.version > meta.savedVersion
        ) {
            void requestSave(path);
        }
    } else if (outcome === "failed") {
        const attempts = (saveAttempts.get(path) ?? 0) + 1;
        saveAttempts.set(path, attempts);

        if (autosaveEnabled() && attempts < 3) {
            const entry = timers.get(path) ?? {
                debounce: null,
                maxWait: null,
                retry: null,
            };

            entry.retry = setTimeout(
                () => void requestSave(path, true),
                Math.min(1000 * 2 ** (attempts - 1), 30_000),
            );
            timers.set(path, entry);
        }
    }

    return outcome;
}

/**
 * Loads a document if needed.
 *
 * Concurrent calls share one task, so a double effect or a fast tab bounce
 * cannot read the same file twice.
 */
export async function ensureDocument(path: string, name?: string): Promise<void> {
    const existing = docs()[path];

    if (existing !== undefined && existing.phase === "ready") {
        if (activePath === path) activateNow(path);
        return;
    }

    const running = loading.get(path);
    if (running !== undefined) {
        await running;
        if (activePath === path) activateNow(path);
        return;
    }

    await acquireOpenSlot();

    const task = loadDocument(path, name ?? existing?.name ?? baseName(path)).finally(() => {
        loading.delete(path);
        releaseOpenSlot();
    });

    loading.set(path, task);
    await task;
}

/** Placeholder shown while `stat_file` is in flight. */
function placeholder(path: string, name: string): DocMeta {
    return {
        path,
        name,
        size: 0,
        mtimeMs: null,
        encoding: "utf8",
        encodingLabel: "UTF-8",
        eol: "lf",
        hasBom: false,
        mode: "editor",
        readOnly: false,
        phase: "opening",
        saveState: "clean",
        savedVersion: 0,
        baseStat: { size: 0, mtimeMs: null, exists: false },
        lastSavedAt: null,
        error: null,
    };
}

async function loadDocument(path: string, name: string): Promise<void> {
    useDocStore.getState().ensure(placeholder(path, name));

    try {
        const probe = await ioApi.statFile(path);

        if (!docs()[path]) return;

        if (probe.isBinary || probe.encoding === "unknown") {
            patch(path, {
                phase: "error",
                error: i18n.t("ave.doc.error.binary"),
                size: probe.size,
                mtimeMs: probe.mtimeMs,
                encoding: probe.encoding,
                encodingLabel: probe.encodingLabel,
                eol: probe.eol,
                hasBom: probe.hasBom,
            });
            return;
        }

        const decision = decideTier(probe, config());

        if (decision.tier === "e") {
            patch(path, {
                phase: "error",
                mode: "large",
                readOnly: true,
                error: i18n.t("ave.doc.error.too-large", { size: formatBytes(probe.size) }),
                size: probe.size,
                mtimeMs: probe.mtimeMs,
                encoding: probe.encoding,
                encodingLabel: probe.encodingLabel,
                eol: probe.eol,
                hasBom: probe.hasBom,
            });
            return;
        }

        if (decision.tier === "d") {
            patch(path, {
                phase: "ready",
                mode: "large",
                readOnly: true,
                size: probe.size,
                mtimeMs: probe.mtimeMs,
                encoding: probe.encoding,
                encodingLabel: probe.encodingLabel,
                eol: probe.eol,
                hasBom: probe.hasBom,
                baseStat: { size: probe.size, mtimeMs: probe.mtimeMs, exists: true },
            });

            if (activePath === path) activateNow(path);
            return;
        }

        const bytes = await ioApi.readFileBytes(path);
        const decoded = await decodeFile(bytes, probe.encoding, probe.encodingLabel);

        // Closed while the bytes were in flight: nothing should come back.
        if (!docs()[path]) return;

        // The editor always holds LF; the file's EOL is restored on save.
        const text = normalizeEol(decoded.text);
        const { unitBytes } = decoded;
        const refined = refineForLongestLine(decision, longestLine(text));

        setRuntimeText(path, text, unitBytes);

        const runtime = getRuntime(path);
        slotOptions.set(path, {
            readOnly: refined.readOnly,
            wrap: refined.wrap,
            full: refined.full,
            indent: detectIndentStyle(text),
        });

        patch(path, {
            phase: "ready",
            mode: "editor",
            readOnly: refined.readOnly,
            size: bytes.length,
            mtimeMs: probe.mtimeMs,
            encoding: probe.encoding,
            encodingLabel: probe.encodingLabel,
            eol: probe.eol,
            hasBom: probe.hasBom,
            baseStat: { size: probe.size, mtimeMs: probe.mtimeMs, exists: true },
            savedVersion: runtime.version,
            saveState: "clean",
            error: null,
        });

        if (activePath === path) activateNow(path);
    } catch (error) {
        log.error(`Failed to open ${path}`, error);

        patch(path, {
            phase: "error",
            error: error instanceof Error ? error.message : String(error),
        });
    }
}

function activateNow(path: string): void {
    if (handle === null) return;

    const meta = docs()[path];
    if (meta === undefined || meta.phase !== "ready" || meta.mode !== "editor") return;

    const runtime = getRuntime(path);

    if (runtime.slot === null) {
        const options = slotOptions.get(path) ?? {};
        runtime.slot = handle.createSlot(path, runtime.text, options);
    }

    handle.activate(runtime.slot);
    activePath = path;

    const settings = config();
    if (settings.restoreScroll !== false && runtime.scroll !== null) {
        handle.setScroll(runtime.scroll);
    }

    handle.trimCache(settings.stateCacheCount ?? 5, settings.stateCacheBytes ?? 128 * 1024 * 1024);

    const pending = pendingCarets.get(path);
    if (pending !== undefined) {
        pendingCarets.delete(path);
        handle.setCursor(pending);
    }
}

/**
 * Closes a tab, waiting for its pending autosave first.
 *
 * A document that cannot be saved stays open — losing edits silently is worse
 * than a tab that refuses to close.
 */
function finishClose(path: string): void {
    clearTimers(path);
    saveAttempts.delete(path);
    handle?.releaseSlot(path);
    forgetRuntime(path);
    slotOptions.delete(path);
    useDocStore.getState().forget(path);
    useFileTabStore.getState().closeFileTab(path);

    if (activePath === path) activePath = null;
    useCloseGuardStore.getState().remove(path);
}

/**
 * Makes a blocked close visible: banners are rendered for the active document,
 * so a dirty background tab must be brought forward before the user can act on
 * its guard.
 */
function revealBlockedDocument(paths: readonly string[]): void {
    const { tabs, activeTabId, activateFileTab } = useFileTabStore.getState();
    const first = tabs.find((tab) => paths.some((path) => isSamePath(tab.path, path)));

    if (first === undefined || first.id === activeTabId) return;
    activateFileTab(first.id);
}

/**
 * Closes a document when it can be closed without asking the user.
 *
 * Returns false when a dirty buffer is still waiting for a decision; callers
 * decide how to collect and reveal those paths.
 */
async function closeWithoutGuard(path: string, force: boolean): Promise<boolean> {
    if (isDirty(path) && !force) {
        if (autosaveEnabled()) await requestSave(path);
        if (isDirty(path)) return false;
    }

    finishClose(path);
    return true;
}

/**
 * Closes a tab without blocking on a dialog.
 *
 * A dirty document is saved first when autosave is enabled. If it is still
 * dirty afterwards, the tab stays open and the content banner takes over the
 * decision (save, overwrite, discard, or cancel). `force` is used only after
 * the user explicitly confirmed discarding the buffer.
 */
export async function closeDocument(
    path: string,
    options: { force?: boolean } = {},
): Promise<boolean> {
    if (await closeWithoutGuard(path, options.force === true)) return true;

    useCloseGuardStore.getState().add([path]);
    revealBlockedDocument([path]);
    return false;
}

/** Saves a guarded document and closes it only when no edits remain. */
export async function saveAndCloseDocument(path: string): Promise<boolean> {
    await requestSave(path);
    if (isDirty(path)) {
        useCloseGuardStore.getState().add([path]);
        revealBlockedDocument([path]);
        return false;
    }
    finishClose(path);
    return true;
}

/** Overwrites disk from the guarded document, then closes it on success. */
export async function overwriteAndCloseDocument(path: string): Promise<boolean> {
    await overwriteDocument(path);
    if (isDirty(path)) {
        useCloseGuardStore.getState().add([path]);
        revealBlockedDocument([path]);
        return false;
    }
    finishClose(path);
    return true;
}

/**
 * Closes the given documents one by one, saving dirty ones first.
 *
 * Sequential rather than parallel: every close may wait for a save. Documents
 * still dirty after that are collected into one non-modal close-guard request.
 */
export async function closeDocuments(paths: readonly string[]): Promise<void> {
    const blocked: string[] = [];
    for (const path of paths) {
        if (!(await closeWithoutGuard(path, false))) blocked.push(path);
    }
    if (blocked.length > 0) {
        useCloseGuardStore.getState().add(blocked, blocked.length > 1);
        revealBlockedDocument(blocked);
    }
}

/**
 * Closes every open document, saving dirty ones first.
 *
 * Used when the workspace changes: dropping tabs through the tab store alone
 * would discard buffers that autosave has not written yet.
 */
export async function closeAllDocuments(): Promise<void> {
    await closeDocuments(useFileTabStore.getState().tabs.map((tab) => tab.path));
}

/**
 * Forgets a document whose file is gone (deleted or moved away).
 *
 * There is nothing left to save to, so the buffer is dropped deliberately after
 * the caller has already removed the entry from disk.
 */
export function forgetDocumentTree(path: string): void {
    for (const docPath of Object.keys(docs())) {
        if (!isSamePath(docPath, path) && !isPathInside(docPath, path)) continue;

        clearTimers(docPath);
        handle?.releaseSlot(docPath);
        forgetRuntime(docPath);
        saveAttempts.delete(docPath);
        slotOptions.delete(docPath);
        useDocStore.getState().forget(docPath);
        useCloseGuardStore.getState().remove(docPath);

        if (activePath === docPath) activePath = null;
    }
}

/**
 * Moves open documents to a new path after a rename.
 *
 * Buffers, undo history, scroll offsets and the save base stat all describe
 * the same file, so they follow the new path instead of being reloaded.
 */
export function renameDocumentTree(from: string, to: string): void {
    if (isSamePath(from, to)) return;

    const store = useDocStore.getState();
    const moves: Array<[string, string]> = [];

    for (const path of Object.keys(store.docs)) {
        const next = rebasePath(path, from, to);
        if (next !== path) moves.push([path, next]);
    }

    for (const [path, next] of moves) {
        const meta = store.docs[path];
        if (meta === undefined) continue;

        clearTimers(path);
        handle?.renameSlot(path, next);
        renameRuntime(path, next);
        saveAttempts.delete(path);

        const options = slotOptions.get(path);
        slotOptions.delete(path);
        if (options !== undefined) slotOptions.set(next, options);

        store.ensure({ ...meta, path: next, name: baseName(next) });
        store.forget(path);

        if (activePath === path) activePath = next;
        if (isDirty(next)) schedule(next);
    }
}

/** Reloads a document from disk, discarding the buffer. */
export async function reloadDocument(path: string): Promise<void> {
    const meta = docs()[path];
    if (meta === undefined || meta.mode !== "editor") return;

    clearTimers(path);
    saveAttempts.delete(path);

    try {
        const probe = await ioApi.statFile(path);

        if (probe.isBinary || probe.encoding === "unknown") {
            patch(path, { phase: "error", error: i18n.t("ave.doc.error.binary") });
            return;
        }

        const bytes = await ioApi.readFileBytes(path);
        const decoded = await decodeFile(bytes, probe.encoding, probe.encodingLabel);
        const text = normalizeEol(decoded.text);
        const { unitBytes } = decoded;
        const decision = refineForLongestLine(decideTier(probe, config()), longestLine(text));

        const runtime = setRuntimeText(path, text, unitBytes);
        slotOptions.set(path, {
            readOnly: decision.readOnly,
            wrap: decision.wrap,
            full: decision.full,
            indent: detectIndentStyle(text),
        });

        // The cached state was built with the old text and indentation unit;
        // drop it so activateNow rebuilds it from the reloaded content.
        handle?.releaseSlot(path);
        runtime.slot = null;

        patch(path, {
            phase: "ready",
            readOnly: decision.readOnly,
            size: bytes.length,
            mtimeMs: probe.mtimeMs,
            encoding: probe.encoding,
            encodingLabel: probe.encodingLabel,
            eol: probe.eol,
            hasBom: probe.hasBom,
            baseStat: { size: probe.size, mtimeMs: probe.mtimeMs, exists: true },
            savedVersion: getRuntime(path).version,
            saveState: "clean",
            error: null,
        });

        if (activePath === path) activateNow(path);
    } catch (error) {
        log.error(`Failed to reload ${path}`, error);
    }
}

/** Replaces the disk despite a conflict, then saves the current buffer. */
export async function overwriteDocument(path: string): Promise<void> {
    if (handle === null) return;

    const snapshot = handle.snapshotOf(path);
    if (snapshot === null) return;

    const outcome = await saveDocument(path, { snapshot, force: true });
    if (outcome === "saved" || outcome === "clean") {
        saveAttempts.delete(path);
        const meta = docs()[path];
        const runtime = peekRuntime(path);
        if (
            autosaveEnabled() &&
            meta !== undefined &&
            runtime !== undefined &&
            runtime.version > meta.savedVersion
        ) {
            void requestSave(path);
        }
    }
}

/** Saves every dirty document before the app closes. */
export async function flushAll(): Promise<void> {
    if (!autosaveEnabled()) return;

    const dirty = Object.values(docs()).filter(
        (doc) => doc.mode === "editor" && !doc.readOnly && isDirty(doc.path),
    );

    await Promise.all(dirty.map((doc) => requestSave(doc.path)));
}

/** Whether any editor buffer still holds unsaved changes. */
export function hasDirtyDocuments(): boolean {
    return Object.values(docs()).some(
        (doc) => doc.mode === "editor" && !doc.readOnly && isDirty(doc.path),
    );
}

/**
 * Watches the backend's `fs-changed` events.
 *
 * Only documents that are clean reload automatically; a dirty document switches
 * to the conflict banner instead, because silently replacing local edits would
 * lose work.
 */
export function installExternalWatcher(): () => void {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let folders: string[] = [];
    let checking = false;
    let recheck = false;

    const clearPending = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
    };

    const runSync = (target?: readonly string[]) => {
        if (disposed || !isWindowActive()) return;
        if (checking) {
            recheck = true;
            return;
        }

        checking = true;
        void checkExternal(target).finally(() => {
            checking = false;
            if (recheck) {
                recheck = false;
                runSync();
            }
        });
    };

    const scheduleSync = () => {
        clearPending();
        if (disposed || !isWindowActive()) return;

        timer = setTimeout(() => {
            timer = null;
            runSync(folders);
        }, 300);
    };

    const unlisten = listen<FsChanged>("fs-changed", (event) => {
        folders = event.payload.folders;
        scheduleSync();
    });

    const onBlur = () => {
        clearPending();
    };

    const onFocus = () => {
        clearPending();
        recheck = false;
        runSync();
    };

    const onVisibilityChange = () => {
        if (document.visibilityState === "hidden") {
            clearPending();
        } else if (isWindowActive()) {
            onFocus();
        }
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
        disposed = true;
        clearPending();
        window.removeEventListener("blur", onBlur);
        window.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        void unlisten.then((off) => {
            if (!disposed) off();
            else off();
        });
    };
}

async function checkExternal(folders?: readonly string[]): Promise<void> {
    for (const meta of Object.values(docs())) {
        if (meta.path !== activePath) continue;
        if (!isWindowActive()) return;
        if (meta.phase !== "ready" || meta.mode !== "editor") continue;
        if (folders !== undefined && !folders.some((folder) => isPathInside(meta.path, folder))) {
            continue;
        }
        if (meta.saveState === "writing") continue;
        if (isDirty(meta.path)) continue;

        try {
            const probe = await ioApi.statFile(meta.path);
            const current = docs()[meta.path];
            if (
                current === undefined ||
                current.path !== activePath ||
                current.phase !== "ready" ||
                current.mode !== "editor"
            ) {
                continue;
            }
            if (!isWindowActive()) return;
            if (current.saveState === "writing" || isDirty(meta.path)) continue;

            const changed =
                probe.size !== current.baseStat.size ||
                Math.abs((probe.mtimeMs ?? 0) - (current.baseStat.mtimeMs ?? 0)) > 2;

            if (!changed) continue;

            await reloadDocument(meta.path);
        } catch {
            // The file may have been deleted between the event and the stat;
            // `reloadDocument` surfaces that on the next attempt.
        }
    }
}

function baseName(path: string): string {
    const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return index === -1 ? path : path.slice(index + 1);
}

function formatBytes(size: number): string {
    const mib = size / (1024 * 1024);
    return mib >= 1 ? `${mib.toFixed(1)} MiB` : `${size} B`;
}

/** Saves the active document now (Ctrl+S). */
export function saveActiveDocument(): Promise<SaveOutcome> {
    return activePath === null ? Promise.resolve("skipped") : requestSave(activePath);
}

/** Exposes the active path for the status bar and shortcuts. */
export function getActivePath(): string | null {
    return activePath;
}

/**
 * Focuses the editor when the current activation asked for it.
 *
 * This is the single place that applies `editor.focusOnSwitch`: the tab effect
 * and re-clicking the active tab both go through it. It does nothing when the
 * request is stale, the document is not ready (the effect runs again once it
 * is), or the user has already focused something else.
 */
export function focusActiveDocument(): void {
    const path = pendingFocusPath;
    if (path === null) return;

    if (config().focusOnSwitch === false) {
        pendingFocusPath = null;
        return;
    }

    if (path !== activePath) return;

    const meta = docs()[path];
    if (meta === undefined || meta.phase !== "ready" || meta.mode !== "editor") return;
    if (handle === null) return;

    pendingFocusPath = null;
    handle.focus();
}

/**
 * Requests editor focus for the tab that is already active.
 *
 * Re-selecting the active tab changes no state, so the content effect cannot
 * run; this sets the same pending request it would have set.
 */
export function requestEditorFocus(): void {
    pendingFocusPath = activePath;
    focusActiveDocument();
}

/**
 * Opens or closes the find/replace panel of the active document (Ctrl+F).
 *
 * The shortcut lives on the window rather than in the editor keymap so it also
 * works while the panel itself has focus, and so it can be rebound in settings.
 * Large-mode documents keep the shortcut inert: they have no editor state, and
 * their viewer does not provide search.
 */
export function toggleFind(): void {
    if (activePath === null || handle === null) return;

    const meta = docs()[activePath];
    if (meta === undefined || meta.phase !== "ready" || meta.mode !== "editor") return;

    if (handle.isFindOpen()) handle.closeFind();
    else handle.openFind();
}
