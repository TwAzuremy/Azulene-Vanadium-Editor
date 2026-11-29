import type { WorkspaceHistoryEntry } from "@/types/explorer/workspace.ts";
import { log } from "@/log/log.ts";

/** `localStorage` key holding the workspace history. */
const WORKSPACE_HISTORY_KEY = "workspace-history";

/**
 * Default newest-first cap, so the panel and the stored string stay small.
 *
 * The effective cap comes from the configuration
 * (`workspace_history_limit`); this constant is the fallback for a missing or
 * unparsable configuration and the default of the config helpers below.
 */
export const WORKSPACE_HISTORY_LIMIT = 10;

/** True for a persisted history entry; anything else is dropped on read. */
function isWorkspaceHistoryEntry(value: unknown): value is WorkspaceHistoryEntry {
    if (typeof value !== "object" || value === null) return false;

    const { path, name } = value as Record<string, unknown>;

    return typeof path === "string" && typeof name === "string";
}

/**
 * Reads the persisted workspace history.
 *
 * The stored value outlives this build (older schemas, hand edits), so it is
 * validated instead of trusted: anything that does not parse into entries is
 * treated as an empty history rather than breaking the explorer.
 *
 * `limit` trims the list to the configured cap; `0` keeps nothing.
 */
export function readWorkspaceHistory(
    limit: number = WORKSPACE_HISTORY_LIMIT,
): WorkspaceHistoryEntry[] {
    try {
        const raw = localStorage.getItem(WORKSPACE_HISTORY_KEY);

        if (raw === null) {
            log.debug("No stored workspace history.");
            return [];
        }

        const parsed: unknown = JSON.parse(raw);

        if (!Array.isArray(parsed)) {
            log.warn("Ignoring the stored workspace history: it is not a list.");
            return [];
        }

        const entries = parsed.filter(isWorkspaceHistoryEntry).slice(0, Math.max(limit, 0));

        log.debug("Read the workspace history:", entries.length, "entries.");

        return entries;
    } catch (error) {
        log.error("Failed to read the workspace history: ", error);

        return [];
    }
}

/** Persists `history` as-is; the in-memory copy stays the source of truth. */
export function saveWorkspaceHistory(history: WorkspaceHistoryEntry[]) {
    try {
        log.debug("Saving the workspace history:", history.length, "entries.");
        localStorage.setItem(WORKSPACE_HISTORY_KEY, JSON.stringify(history));
    } catch (error) {
        log.error("Failed to persist the workspace history: ", error);
    }
}

/**
 * Moves `entry` to the front of `history`, dropping any older copy and trimming
 * the list to `limit` (the configured cap; `0` records nothing).
 *
 * Newest first keeps the panel ordered by use, and de-duplicating by path means
 * re-opening a workspace never leaves two rows behind.
 */
export function addWorkspaceToHistory(
    history: WorkspaceHistoryEntry[],
    entry: WorkspaceHistoryEntry,
    limit: number = WORKSPACE_HISTORY_LIMIT,
): WorkspaceHistoryEntry[] {
    if (limit <= 0) return [];

    const rest = history.filter((item) => item.path !== entry.path);

    return [entry, ...rest].slice(0, limit);
}
