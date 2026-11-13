import { create } from "zustand/react";
import type { Workspace } from "@/types/explorer/workspace.ts";
import { log } from "@/log/log.ts";

/**
 * Store state and actions for the opened workspace.
 *
 * The workspace is opened by the explorer, but other parts of the layout need
 * to know what is open too — the footer breadcrumb resolves the active file
 * against it. Keeping it in a store gives both branches one source of truth,
 * instead of the explorer's local state plus a copy synchronized by effects.
 *
 * `null` means no workspace has been opened yet; it is not the same as an open
 * workspace whose root listing happens to be empty.
 */
type WorkspaceStore = {
    /** The opened workspace, or `null` when none is open. */
    workspace: Workspace | null;

    /** Replaces the open workspace; `null` closes it. */
    setWorkspace: (workspace: Workspace | null) => void;
};

/** Zustand store for the workspace the explorer is showing. */
export const useWorkspaceStore = create<WorkspaceStore>((set) => ({
    workspace: null,
    setWorkspace: (workspace) => {
        if (workspace === null) {
            log.debug("Cleared the open workspace.");
        } else {
            log.debug("Workspace set:", workspace.path, "entries:", workspace.entries.length);
        }

        set({ workspace });
    },
}));
