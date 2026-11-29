import { useCallback, useEffect, useState } from "react";
import type { WorkspaceHistoryEntry } from "@/types/explorer/workspace.ts";
import { log } from "@/log/log.ts";
import { useConfigStore } from "@/stores/config.ts";
import {
    addWorkspaceToHistory,
    readWorkspaceHistory,
    saveWorkspaceHistory,
    WORKSPACE_HISTORY_LIMIT,
} from "@features/explorer/workspaceHistory.ts";

type UseWorkspaceHistoryResult = {
    /** Recently opened workspaces, newest first. */
    history: WorkspaceHistoryEntry[];

    /** Records a workspace that was opened successfully. */
    remember: (entry: WorkspaceHistoryEntry) => void;

    /** Empties in-memory history; the persistence effect clears the stored copy. */
    clear: () => void;
};

/**
 * Owns the workspace history: the state the history panel reads, plus the
 * `localStorage` mirror.
 *
 * The stored copy is written from an effect on every change, so the rendered
 * panel and what survives a reload can never drift apart.
 *
 * The cap comes from the configuration (`workspace_history_limit`): lowering it
 * trims the in-memory list on the next render (the persistence effect then
 * mirrors the shorter list), and `0` keeps no entries at all.
 */
export function useWorkspaceHistory(): UseWorkspaceHistoryResult {
    const limit = useConfigStore(
        (state) => state.config?.workspace_history_limit ?? WORKSPACE_HISTORY_LIMIT,
    );

    // Read during the first render: the history panel must not paint empty and
    // then fill in one frame later.
    const [history, setHistory] = useState<WorkspaceHistoryEntry[]>(() =>
        readWorkspaceHistory(limit),
    );

    useEffect(() => {
        saveWorkspaceHistory(history);
    }, [history]);

    // A smaller cap hides and drops the excess instead of leaving rows that the
    // stored copy would not keep after a reload.
    useEffect(() => {
        setHistory((previous) => (previous.length > limit ? previous.slice(0, limit) : previous));
    }, [limit]);

    const remember = useCallback(
        (entry: WorkspaceHistoryEntry) => {
            log.debug("Remembering the workspace in the history:", entry.path);
            setHistory((previous) => addWorkspaceToHistory(previous, entry, limit));
        },
        [limit],
    );

    const clear = useCallback(() => {
        log.info("Clearing the workspace history.");
        setHistory([]);
    }, []);

    return { history, remember, clear };
}
