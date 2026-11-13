import { useCallback, useEffect, useState } from "react";
import type { WorkspaceHistoryEntry } from "@/types/explorer/workspace.ts";
import { log } from "@/log/log.ts";
import {
    addWorkspaceToHistory,
    readWorkspaceHistory,
    saveWorkspaceHistory,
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
 */
export function useWorkspaceHistory(): UseWorkspaceHistoryResult {
    // Read during the first render: the history panel must not paint empty and
    // then fill in one frame later.
    const [history, setHistory] = useState<WorkspaceHistoryEntry[]>(readWorkspaceHistory);

    useEffect(() => {
        saveWorkspaceHistory(history);
    }, [history]);

    const remember = useCallback((entry: WorkspaceHistoryEntry) => {
        log.debug("Remembering the workspace in the history:", entry.path);
        setHistory((previous) => addWorkspaceToHistory(previous, entry));
    }, []);

    const clear = useCallback(() => {
        log.info("Clearing the workspace history.");
        setHistory([]);
    }, []);

    return { history, remember, clear };
}
