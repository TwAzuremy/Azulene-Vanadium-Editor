import "./ave-explorer.scss";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCallback, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { basename } from "@tauri-apps/api/path";
import { openPath } from "@tauri-apps/plugin-opener";
import { fsApi } from "@/api/fs";
import type { FileEntry } from "@/types/explorer/fs.ts";
import type { FolderState } from "@/types/explorer/workspace.ts";
import { log } from "@/log/log.ts";
import AveExplorerHeader from "./AveExplorerHeader.tsx";
import AveFileList from "./AveFileList.tsx";
import { flattenTree } from "@features/explorer/flattenTree.ts";
import { useWorkspaceHistory } from "@/hooks/useWorkspaceHistory.ts";
import { useTabStore } from "@/stores/tab.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import AveFileSearch from "@/components/common/explorer/AveFileSearch.tsx";

const AveExplorer = () => {
    const workspace = useWorkspaceStore((state) => state.workspace);
    const setWorkspace = useWorkspaceStore((state) => state.setWorkspace);
    const [folders, setFolders] = useState<Map<string, FolderState>>(() => new Map());
    // Matches of the active file search; `null` means the tree is shown instead.
    const [searchResults, setSearchResults] = useState<FileEntry[] | null>(null);
    const { history, remember, clear } = useWorkspaceHistory();
    const openTab = useTabStore((state) => state.openTab);

    const scrollRef = useRef<HTMLDivElement>(null);
    // Guards against a second request for a folder that is still loading.
    const loadingFolders = useRef<Set<string>>(new Set());

    // Search results replace the tree while a query is active. They are flat,
    // so every match sits at depth 0.
    const rows = useMemo(
        () =>
            searchResults === null
                ? flattenTree(workspace?.entries ?? [], folders)
                : searchResults.map((node) => ({ node, depth: 0 })),
        [searchResults, workspace, folders],
    );

    /**
     * Opens the directory at `path` and records it in the history.
     *
     * Reached once a directory is known — picked in the dialog or chosen from
     * the history — so both routes share the listing and commit logic.
     */
    async function loadWorkspace(path: string) {
        const name = (await basename(path)) || path;
        const entries = await fsApi.list(path);

        // Commit name and entries together, so a failed listing never leaves
        // the header pointing at a workspace whose files are not shown.
        setWorkspace({ path, name, entries });
        // A new workspace starts collapsed, at the top of the list.
        setFolders(new Map());
        // Results from the previous workspace would otherwise cover the new one.
        setSearchResults(null);
        scrollRef.current?.scrollTo({ top: 0 });

        // Only a workspace that listed successfully is worth remembering.
        remember({ path, name });
    }

    /**
     * Loads the workspace at `path`, or — when `path` is omitted or `null` —
     * asks the user to pick one in the system dialog first.
     */
    async function getWorkspaceFileList(path: string | null = null) {
        try {
            let selected = path;

            if (selected === null) {
                selected = await open({
                    directory: true,
                    multiple: false,
                });

                // `null` means the dialog was canceled: keep the current workspace.
                if (selected === null) return;
            }

            await loadWorkspace(selected);
        } catch (error) {
            log.error("Failed to load the workspace: ", error);
        }
    }

    async function openFolderInSysDrive() {
        const path = workspace?.path;

        if (!path) return;
        await openPath(path);
    }

    const toggleFolder = useCallback(
        async (node: FileEntry) => {
            if (!node.isFolder) return;

            const state = folders.get(node.path);

            if (state?.expanded) {
                setFolders((prev) => {
                    const next = new Map(prev);
                    next.set(node.path, { expanded: false, children: state.children });
                    return next;
                });
                return;
            }

            // Children are loaded once; later expansions reuse the cached listing.
            if (state?.children) {
                setFolders((prev) => {
                    const next = new Map(prev);
                    next.set(node.path, { expanded: true, children: state.children });
                    return next;
                });
                return;
            }

            if (loadingFolders.current.has(node.path)) return;
            loadingFolders.current.add(node.path);

            try {
                const children = await fsApi.list(node.path);

                setFolders((prev) => {
                    const next = new Map(prev);
                    next.set(node.path, { expanded: true, children });
                    return next;
                });
            } catch (error) {
                log.error(`Failed to read folder: ${node.path}`, error);
            } finally {
                loadingFolders.current.delete(node.path);
            }
        },
        [folders],
    );

    return (
        <div className={"ave-explorer"}>
            <AveExplorerHeader
                workspace={workspace}
                history={history}
                onOpenWorkspace={() => {
                    void getWorkspaceFileList();
                }}
                onOpenInSystemDisk={() => {
                    void openFolderInSysDrive();
                }}
                onOpenHistoryEntry={(path) => {
                    void getWorkspaceFileList(path);
                }}
                onClearHistory={clear}
            />
            <AveFileSearch
                // Remounting clears the box: a query from the previous workspace
                // no longer means anything, and `AveInput` has no controlled value.
                key={workspace?.path ?? ""}
                workspacePath={workspace?.path ?? null}
                onResults={setSearchResults}
            />
            <AveDivider />
            <AveFileList
                scrollRef={scrollRef}
                rows={rows}
                folders={folders}
                onToggle={toggleFolder}
                onOpenFile={(node) => {
                    openTab(node.path, node.name);
                }}
                searchResults={searchResults}
                hasWorkspace={workspace !== null}
                onOpenWorkspace={() => {
                    void getWorkspaceFileList();
                }}
            />
        </div>
    );
};

export default AveExplorer;
