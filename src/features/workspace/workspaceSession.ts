import { log } from "@/log/log.ts";
import { ioApi } from "@api/io.ts";
import { useCaretStore } from "@/stores/caret.ts";
import { useConfigStore } from "@/stores/config.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import { isPathInside, isSamePath, pathKey } from "@features/explorer/pathUtils.ts";
import { restoreCursor } from "@features/editor/session.ts";

/** Caret remembered for one restored file, 1-based like the status bar. */
export type WorkspaceSessionCaret = { line: number; column: number };

/** One file tab remembered for a workspace. */
export type WorkspaceSessionTab = { path: string; name: string };

/**
 * Open files of one workspace.
 *
 * Sessions are written while the application runs for every workspace the user
 * visits, which is what lets A → B → A restore A's tabs. On exit only the
 * workspace that was open survives (see {@link finalizeWorkspaceSessions}), so
 * a temporary visit never outlives the run that made it.
 */
export type WorkspaceSession = {
    /** Absolute workspace path, kept for logging and diagnostics. */
    path: string;
    /** Workspace folder name, shown when the session is restored. */
    name: string;
    /** Tabs in the order they were open. */
    tabs: WorkspaceSessionTab[];
    /** Path of the tab that was active, when it still exists in `tabs`. */
    activeTab: string | null;
    /** Caret per tab, keyed by {@link pathKey}. */
    carets: Record<string, WorkspaceSessionCaret>;
    /** Unix milliseconds of the last write, used to evict old sessions. */
    savedAt: number;
};

/** Key of the session map in `localStorage`. */
const SESSION_KEY = "workspace-sessions";

/**
 * Workspaces kept at once. Visits are temporary by design, so a small cap is
 * enough for the A → B → A case while keeping the blob bounded.
 */
const SESSION_LIMIT = 10;

/** Coalesces rapid tab/caret churn into one write. */
const WRITE_DELAY_MS = 400;

/** Carets collected while the application runs; merged into every capture. */
const carets = new Map<string, WorkspaceSessionCaret>();

let writeTimer: ReturnType<typeof setTimeout> | null = null;

function isCaret(value: unknown): value is WorkspaceSessionCaret {
    if (typeof value !== "object" || value === null) return false;

    const caret = value as Partial<WorkspaceSessionCaret>;
    return Number.isFinite(caret.line) && Number.isFinite(caret.column);
}

function isTab(value: unknown): value is WorkspaceSessionTab {
    if (typeof value !== "object" || value === null) return false;

    const tab = value as Partial<WorkspaceSessionTab>;
    return typeof tab.path === "string" && tab.path !== "" && typeof tab.name === "string";
}

function isSession(value: unknown): value is WorkspaceSession {
    if (typeof value !== "object" || value === null) return false;

    const session = value as Partial<WorkspaceSession>;

    return (
        typeof session.path === "string" &&
        typeof session.name === "string" &&
        Array.isArray(session.tabs) &&
        session.tabs.every(isTab) &&
        (typeof session.activeTab === "string" || session.activeTab === null) &&
        typeof session.carets === "object" &&
        session.carets !== null &&
        Object.values(session.carets).every(isCaret) &&
        Number.isFinite(session.savedAt)
    );
}

/** Reads the stored blob, treating an unavailable `localStorage` as empty. */
function readRaw(): string | null {
    try {
        return localStorage.getItem(SESSION_KEY);
    } catch (error) {
        log.error("Failed to read the workspace sessions:", error);
        return null;
    }
}

/** Reads the whole session map, dropping entries a hand-edited blob invalidated. */
function readAll(): Record<string, WorkspaceSession> {
    const raw = readRaw();

    if (raw === null) return {};

    try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) return {};

        const sessions: Record<string, WorkspaceSession> = {};

        for (const [key, value] of Object.entries(parsed)) {
            if (isSession(value)) sessions[key] = value;
        }

        return sessions;
    } catch (error) {
        log.warn("Discarding an unreadable workspace session store:", error);
        return {};
    }
}

function writeAll(sessions: Record<string, WorkspaceSession>): void {
    try {
        localStorage.setItem(SESSION_KEY, JSON.stringify(sessions));
    } catch (error) {
        log.error("Failed to persist the workspace sessions:", error);
    }
}

/** Session saved for `path`, or `null` when it was never captured. */
export function readWorkspaceSession(path: string): WorkspaceSession | null {
    return readAll()[pathKey(path)] ?? null;
}

/** Stores `session`, evicting the oldest entries past {@link SESSION_LIMIT}. */
export function saveWorkspaceSession(session: WorkspaceSession): void {
    const sessions = readAll();

    sessions[pathKey(session.path)] = session;

    const keys = Object.keys(sessions);
    if (keys.length > SESSION_LIMIT) {
        const oldest = keys
            .sort((a, b) => sessions[a].savedAt - sessions[b].savedAt)
            .slice(0, keys.length - SESSION_LIMIT);

        for (const key of oldest) delete sessions[key];
    }

    writeAll(sessions);
}

/**
 * Drops every session except `keepPath`.
 *
 * Called on exit (only the workspace that was open survives) and when a fixed
 * startup path is configured (that workspace is the only one worth keeping).
 */
export function pruneWorkspaceSessions(keepPath: string | null): void {
    const sessions = readAll();
    const keep = keepPath === null ? null : pathKey(keepPath);

    for (const key of Object.keys(sessions)) {
        if (key !== keep) delete sessions[key];
    }

    writeAll(sessions);
}

/** Caret map filtered to the tabs that are actually part of `tabs`. */
function caretsFor(tabs: readonly WorkspaceSessionTab[]): Record<string, WorkspaceSessionCaret> {
    const own = new Set(tabs.map((tab) => pathKey(tab.path)));
    const result: Record<string, WorkspaceSessionCaret> = {};

    for (const [key, caret] of carets) {
        if (own.has(key)) result[key] = caret;
    }

    return result;
}

/**
 * Captures the open tabs and carets of `path` as its session.
 *
 * Returns `null` when the setting is off, so callers can skip the write path
 * entirely instead of persisting state that will never be restored.
 */
export function captureWorkspaceSession(path: string, name: string): WorkspaceSession | null {
    if (useConfigStore.getState().config?.restore_open_files === false) return null;

    const { tabs, activeTabId } = useFileTabStore.getState();
    const own = tabs.filter((tab) => isSamePath(tab.path, path) || isPathInside(tab.path, path));

    const session: WorkspaceSession = {
        path,
        name,
        tabs: own.map((tab) => ({ path: tab.path, name: tab.name })),
        activeTab: own.some((tab) => tab.id === activeTabId) ? activeTabId : null,
        carets: caretsFor(own),
        savedAt: Date.now(),
    };

    log.debug("Capturing the workspace session:", path, "tabs:", session.tabs.length);
    saveWorkspaceSession(session);

    return session;
}

/**
 * Opens the files of `session` and restores their carets.
 *
 * Files deleted since the session was written are skipped rather than restored
 * as error tabs; the caret is registered before activation so the editor view
 * receives it as soon as each document finishes loading.
 */
export async function applyWorkspaceSession(session: WorkspaceSession): Promise<boolean> {
    if (useConfigStore.getState().config?.restore_open_files === false) return false;

    const available: WorkspaceSessionTab[] = [];

    for (const tab of session.tabs) {
        try {
            const meta = await ioApi.statFile(tab.path);
            if (meta.isBinary) continue;
            available.push(tab);
        } catch (error) {
            log.debug("Skipping a restored tab that no longer opens:", tab.path, error);
        }
    }

    if (available.length === 0) return false;

    const store = useFileTabStore.getState();

    for (const tab of available) {
        const caret = session.carets[pathKey(tab.path)];
        if (caret !== undefined) restoreCursor(tab.path, caret);
        store.openFileTab(tab.path, tab.name);
    }

    // `activeTab` holds the stored path, which can differ from the tab's own
    // path by casing; activate the tab that actually exists so the bar never
    // ends up with no active tab.
    const restored = available.find(
        (tab) => session.activeTab !== null && isSamePath(tab.path, session.activeTab),
    );
    const active = restored?.path ?? available[0].path;

    store.activateFileTab(active);
    log.info("Restored the workspace session:", session.path, "tabs:", available.length);

    return true;
}

/**
 * Persists the caret of the active document after the debounce, and keeps the
 * running caret map current.
 */
function scheduleWrite(): void {
    if (writeTimer !== null) clearTimeout(writeTimer);

    writeTimer = setTimeout(() => {
        writeTimer = null;

        const workspace = useWorkspaceStore.getState().workspace;
        if (workspace === null) return;

        captureWorkspaceSession(workspace.path, workspace.name);
    }, WRITE_DELAY_MS);
}

/**
 * Mirrors the active caret and the open tabs into the current workspace's
 * session while the application runs.
 *
 * A subscription instead of React state keeps this out of the render path: the
 * editor publishes carets on every keystroke and no component needs to re-render
 * because of it.
 */
export function installWorkspaceSessionRecorder(): () => void {
    const unsubscribeCaret = useCaretStore.subscribe((state) => {
        if (state.caret === null) return;

        carets.set(pathKey(state.caret.path), {
            line: state.caret.line,
            column: state.caret.column,
        });

        scheduleWrite();
    });

    const unsubscribeTabs = useFileTabStore.subscribe(() => scheduleWrite());
    const unsubscribeWorkspace = useWorkspaceStore.subscribe(() => scheduleWrite());

    return () => {
        if (writeTimer !== null) {
            clearTimeout(writeTimer);
            writeTimer = null;
        }

        unsubscribeCaret();
        unsubscribeTabs();
        unsubscribeWorkspace();
    };
}

/**
 * Writes the current workspace and forgets every other one.
 *
 * Called right before the window is destroyed: temporary visits must not be
 * restored after a restart, and the workspace that is open must be.
 */
export function finalizeWorkspaceSessions(): void {
    if (writeTimer !== null) {
        clearTimeout(writeTimer);
        writeTimer = null;
    }

    const workspace = useWorkspaceStore.getState().workspace;

    if (workspace !== null) captureWorkspaceSession(workspace.path, workspace.name);

    pruneWorkspaceSessions(workspace?.path ?? null);
}
