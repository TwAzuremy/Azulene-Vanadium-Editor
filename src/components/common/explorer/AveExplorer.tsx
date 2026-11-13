import "./ave-explorer.scss";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { useTranslation } from "react-i18next";
import { notification } from "@/stores/notification.ts";

const AveExplorer = () => {
    const { t } = useTranslation();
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
        log.debug("Loading the workspace at:", path);

        const name = (await basename(path)) || path;
        const entries = await fsApi.list(path);

        log.info("Workspace loaded:", name, "| path:", path, "| entries:", entries.length);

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
                log.debug("Opening the workspace picker.");
                selected = await open({
                    directory: true,
                    multiple: false,
                });

                // `null` means the dialog was canceled: keep the current workspace.
                if (selected === null) {
                    log.debug("Workspace picker canceled, keeping the current workspace.");
                    return;
                }

                log.debug("Workspace picker selected:", selected);
            }

            await loadWorkspace(selected);
        } catch (error) {
            log.error("Failed to load the workspace: ", error);
            notification.error(t("ave.notification.workspace.open-failed"));
        }
    }

    async function openFolderInSysDrive() {
        const path = workspace?.path;

        if (!path) return;

        try {
            log.debug("Revealing the workspace in the system file manager:", path);
            await openPath(path);
            log.debug("Revealed the workspace:", path);
        } catch (error) {
            log.error("Failed to reveal the workspace in the system file manager:", path, error);
            notification.error(t("ave.notification.reveal.failed"));
        }
    }

    const toggleFolder = useCallback(
        async (node: FileEntry) => {
            if (!node.isFolder) return;

            const state = folders.get(node.path);

            if (state?.expanded) {
                log.debug("Collapsing the folder:", node.path);
                setFolders((prev) => {
                    const next = new Map(prev);
                    next.set(node.path, { expanded: false, children: state.children });
                    return next;
                });
                return;
            }

            // Children are loaded once; later expansions reuse the cached listing.
            if (state?.children) {
                log.debug("Expanding the folder from the cached listing:", node.path);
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
                log.debug("Loading the children of:", node.path);
                const children = await fsApi.list(node.path);

                log.debug("Folder loaded:", node.path, "| entries:", children.length);

                setFolders((prev) => {
                    const next = new Map(prev);
                    next.set(node.path, { expanded: true, children });
                    return next;
                });
            } catch (error) {
                log.error(`Failed to read folder: ${node.path}`, error);
                notification.error(t("ave.notification.folder.read-failed"));
            } finally {
                loadingFolders.current.delete(node.path);
            }
        },
        [folders, t],
    );

    /**
     * Re-reads one folder whose listing a paste changed.
     *
     * The workspace root lives in the store, every other folder in the local
     * cache: a root refresh replaces `entries`, a nested one replaces the cached
     * children while keeping the folder's expanded state. Folders that were
     * never expanded keep their placeholder — there is nothing cached to
     * update, and the listing is loaded on first expansion anyway.
     */
    const refreshFolder = useCallback(
        async (folderPath: string) => {
            try {
                const children = await fsApi.list(folderPath);
                const current = useWorkspaceStore.getState().workspace;

                if (current !== null && folderPath.toLowerCase() === current.path.toLowerCase()) {
                    setWorkspace({ ...current, entries: children });
                    return;
                }

                setFolders((prev) => {
                    const state = prev.get(folderPath);

                    if (state === undefined) return prev;

                    const next = new Map(prev);
                    next.set(folderPath, { expanded: state.expanded, children });
                    return next;
                });
            } catch (error) {
                // The folder may have been moved or removed by the paste; the
                // parent's refresh already dropped its row.
                log.error(`Failed to refresh folder: ${folderPath}`, error);
            }
        },
        [setWorkspace],
    );

    // The menu reports the folders it changed through a DOM event instead of
    // reaching into the explorer's state: the two live in different component
    // tree branches and neither owns the other.
    useEffect(() => {
        function onFilesChanged(event: Event) {
            const detail = (event as CustomEvent<{ folders?: string[] }>).detail;

            for (const folderPath of detail?.folders ?? []) {
                void refreshFolder(folderPath);
            }
        }

        window.addEventListener("ave:files-changed", onFilesChanged);

        return () => window.removeEventListener("ave:files-changed", onFilesChanged);
    }, [refreshFolder]);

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
