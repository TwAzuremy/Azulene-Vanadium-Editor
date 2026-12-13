import "./ave-explorer.scss";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { basename } from "@tauri-apps/api/path";
import { openPath } from "@tauri-apps/plugin-opener";
import { fsApi } from "@/api/fs";
import { watchApi } from "@/api/watch.ts";
import type { FileEntry, FsChanged } from "@/types/explorer/fs.ts";
import type { FolderState } from "@/types/explorer/workspace.ts";
import { log } from "@/log/log.ts";
import AveExplorerHeader from "./AveExplorerHeader.tsx";
import AveFileList from "./AveFileList.tsx";
import { flattenTree } from "@features/explorer/flattenTree.ts";
import { isPathInside, isSamePath, rebasePath } from "@features/explorer/pathUtils.ts";
import { useWorkspaceHistory } from "@/hooks/useWorkspaceHistory.ts";
import { readWorkspaceHistory } from "@features/explorer/workspaceHistory.ts";
import { useConfigStore } from "@/stores/config.ts";
import { useDebounceFn } from "@/hooks/useDebounceFn.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { closeAllDocuments } from "@features/editor/session.ts";
import {
    applyWorkspaceSession,
    captureWorkspaceSession,
    pruneWorkspaceSessions,
    readWorkspaceSession,
} from "@features/workspace/workspaceSession.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import { useCreateStore } from "@/stores/create.ts";
import AveFileSearch from "@/components/common/explorer/AveFileSearch.tsx";
import { useTranslation } from "react-i18next";
import { notification } from "@/stores/notification.ts";

/**
 * Whether the page is visible and holds the keyboard focus.
 *
 * The watcher can report changes at any time, but a tree nobody is looking at
 * does not need to be re-listed: those events are remembered and recovered with
 * one full refresh when the window becomes active again.
 */
function isPageActive(): boolean {
    return document.visibilityState === "visible" && document.hasFocus();
}

const AveExplorer = () => {
    const { t } = useTranslation();
    const workspace = useWorkspaceStore((state) => state.workspace);
    const setWorkspace = useWorkspaceStore((state) => state.setWorkspace);
    const workspacePath = workspace?.path ?? null;
    const [folders, setFolders] = useState<Map<string, FolderState>>(() => new Map());
    // Matches of the active file search; `null` means the tree is shown instead.
    const [searchResults, setSearchResults] = useState<FileEntry[] | null>(null);
    const { history, remember, clear } = useWorkspaceHistory();
    const openFileTab = useFileTabStore((state) => state.openFileTab);
    // Filtered at render time rather than when a listing is cached, so toggling
    // the setting updates the tree without re-listing every open folder.
    const showHidden = useConfigStore((state) => state.config?.show_hidden_files !== false);

    // A pending creation adds a draft row to the tree before anything exists on
    // disk; the row's editor commits the name to the backend.
    const draft = useCreateStore((state) => state.draft);
    const cancelCreate = useCreateStore((state) => state.cancelCreate);

    const scrollRef = useRef<HTMLDivElement>(null);
    // Identifies the latest workspace load, so a slow earlier one cannot commit.
    const loadId = useRef(0);
    // Guards against a second request for a folder that is still loading.
    const loadingFolders = useRef<Set<string>>(new Set());
    // Folders named by watcher events since the last debounced refresh.
    const pendingFolders = useRef<Set<string>>(new Set());
    // Set when watcher events arrived while the window was not focused; a full
    // refresh on focus recovers every listing those events were dropped for.
    const pendingFullRefresh = useRef(false);
    // Latest folder cache, readable from callbacks without resubscribing them.
    const foldersRef = useRef(folders);

    useEffect(() => {
        foldersRef.current = folders;
    }, [folders]);

    // Search results replace the tree while a query is active. They are flat,
    // so every match sits at depth 0. A pending creation is still shown: its
    // draft row has no listing to be filtered by and the editor must keep the
    // focus it is given.
    const rows = useMemo(() => {
        const tree =
            searchResults === null
                ? flattenTree(workspace?.entries ?? [], folders, 0, [], (entry) =>
                      showHidden ? true : !entry.isHidden,
                  )
                : searchResults
                      .filter((node) => showHidden || !node.isHidden)
                      .map((node) => ({ node, depth: 0 }));

        if (draft === null) return tree;

        // The row is synthetic — `path` only identifies it (virtualizer key,
        // focus target) and never names a file until the name is committed.
        const draftNode: FileEntry = {
            name: "",
            isFolder: draft.kind === "folder",
            isHidden: false,
            ext: "",
            path: draft.path,
            size: 0,
        };

        const parentIndex =
            workspace === null
                ? -1
                : tree.findIndex((row) => isSamePath(row.node.path, draft.parentPath));

        // The workspace root has no row of its own (and a search result may not
        // include the destination), so those drafts start at depth 0.
        const isRootDraft =
            parentIndex === -1 &&
            (workspace === null || isSamePath(draft.parentPath, workspace.path));

        if (parentIndex === -1 && !isRootDraft && searchResults === null) return tree;

        const parentDepth = parentIndex === -1 ? -1 : tree[parentIndex].depth;
        const siblingDepth = parentDepth + 1;

        // A draft belongs with the files of its directory: after the last
        // folder of that directory (including that folder's children), but
        // before the first file. Without a folder sibling it starts the block.
        let insertAt = parentIndex + 1;

        for (let index = parentIndex + 1; index < tree.length; index += 1) {
            const row = tree[index];

            // Rows after the parent's subtree belong to another directory.
            if (row.depth <= parentDepth) break;

            // A child of an earlier folder — already past its insertion point.
            if (row.depth !== siblingDepth) continue;

            // Files are sorted after folders, so the first file ends the block.
            if (!row.node.isFolder) break;

            // Skip the folder's descendants: the draft goes after the whole
            // folder, not between the folder and its children.
            insertAt = index + 1;

            while (insertAt < tree.length && tree[insertAt].depth > siblingDepth) {
                insertAt += 1;
            }

            index = insertAt - 1;
        }

        const draftRow = { node: draftNode, depth: siblingDepth };

        return [...tree.slice(0, insertAt), draftRow, ...tree.slice(insertAt)];
    }, [draft, folders, searchResults, showHidden, workspace]);

    /**
     * Opens the directory at `path` and records it in the history.
     *
     * Reached once a directory is known — picked in the dialog or chosen from
     * the history — so both routes share the listing and commit logic.
     */
    async function loadWorkspace(path: string) {
        const requestId = ++loadId.current;

        log.debug("Loading the workspace at:", path);

        const name = (await basename(path)) || path;
        const entries = await fsApi.list(path);

        // A newer pick or history entry started meanwhile: its listing is the
        // one the window should show, not this earlier, slower answer.
        if (requestId !== loadId.current) {
            log.debug("Dropping a stale workspace load:", path);
            return;
        }

        log.info("Workspace loaded:", name, "| path:", path, "| entries:", entries.length);

        // Read the committed workspace before replacing it: the render closure
        // may be older than a workspace opened since it was captured.
        const previous = useWorkspaceStore.getState().workspace;
        const switching = previous === null || !isSamePath(previous.path, path);

        // Capture before the store changes: once the new workspace is committed
        // the tab list already describes the new one. Reading the session to
        // restore happens here too, before any debounced recorder write can
        // replace it with this workspace's still-empty tab list.
        const restored = switching ? readWorkspaceSession(path) : null;
        if (switching && previous !== null) captureWorkspaceSession(previous.path, previous.name);

        // Commit name and entries together, so a failed listing never leaves
        // the header pointing at a workspace whose files are not shown.
        setWorkspace({ path, name, entries });

        // Tabs belong to the workspace that opened them: switching drops them
        // instead of leaving the bar and the breadcrumb on paths the new
        // workspace does not list. Re-opening the same folder keeps them.
        if (switching) {
            // Closing through the session saves dirty buffers first; the tab
            // store alone would drop them. Await so a restore below cannot be
            // undone by the close of the previous workspace's tabs.
            await closeAllDocuments();

            if (restored !== null) await applyWorkspaceSession(restored);
        }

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

    // Set once the configured startup workspace has been requested: StrictMode
    // mounts the component twice in development, and a second listing would
    // drop the first one's tabs (same path, but a redundant full load).
    const startupAttempted = useRef(false);

    /**
     * Opens the workspace selected in the settings on launch.
     *
     * `"empty"` keeps the picker-only behaviour; `"last"` restores the newest
     * history entry; `"path"` uses the fixed path. A missing or unreadable
     * history/path is not an error worth a card — the user simply starts empty.
     */
    useEffect(() => {
        if (startupAttempted.current) return;
        startupAttempted.current = true;

        const config = useConfigStore.getState().config;
        const mode = config?.startup_workspace ?? "empty";

        if (mode === "empty") return;

        const path =
            mode === "path"
                ? (config?.startup_workspace_path ?? "")
                : (readWorkspaceHistory(config?.workspace_history_limit)[0]?.path ?? "");

        if (path === "") {
            log.debug("No startup workspace to open for mode:", mode);
            return;
        }

        // A fixed startup path is the only workspace worth keeping, so the
        // temporary visits of the previous run are dropped before it opens.
        if (mode === "path") pruneWorkspaceSessions(path);

        log.debug("Opening the startup workspace:", path);
        void getWorkspaceFileList(path);
        // One-shot on purpose: later configuration changes must not yank the
        // current workspace away.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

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

    const openFile = useCallback(
        (node: FileEntry) => {
            openFileTab(node.path, node.name);
        },
        [openFileTab],
    );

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

    // A draft belongs to the workspace it was started in: the row's parent may
    // not exist in the next one, and focusing its editor there would create an
    // entry somewhere the user no longer sees.
    useEffect(() => {
        cancelCreate();
    }, [cancelCreate, workspacePath]);

    // A draft inside a collapsed folder would have no row to edit, so the
    // destination is expanded before the editor shows up.
    useEffect(() => {
        if (draft === null || workspace === null || searchResults !== null) return;
        if (isSamePath(draft.parentPath, workspace.path)) return;

        const parent = rows.find((row) => isSamePath(row.node.path, draft.parentPath))?.node;

        if (parent === void 0 || !parent.isFolder) return;
        if (folders.get(parent.path)?.expanded) return;

        void toggleFolder(parent);
    }, [draft, folders, rows, searchResults, toggleFolder, workspace]);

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

                    if (state === void 0) return prev;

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

    /**
     * Re-reads the workspace root and every folder that is currently cached.
     *
     * Used when the window regains focus after missed watcher events: the
     * events only name the folders they touched, so one pass over everything
     * the tree can show is the safest recovery.
     */
    const refreshAll = useCallback(async () => {
        const current = useWorkspaceStore.getState().workspace;
        const foldersToRefresh = new Set(foldersRef.current.keys());

        if (current !== null) foldersToRefresh.add(current.path);

        // Sequential on purpose: a deeply expanded tree would otherwise fire one
        // IPC round-trip per folder at the same moment when focus returns.
        for (const folderPath of foldersToRefresh) {
            await refreshFolder(folderPath);
        }
    }, [refreshFolder]);

    /**
     * Applies the folders collected from watcher events.
     *
     * Focus can leave during the debounce window; in that case the batch turns
     * into the deferred full refresh instead of updating listings that are not
     * visible.
     */
    const flushPendingFolders = useCallback(async () => {
        if (!isPageActive()) {
            if (pendingFolders.current.size > 0 || pendingFullRefresh.current) {
                pendingFullRefresh.current = true;
            }

            return;
        }

        // A full-refresh request (overflow or failed read) names no folders, so
        // it escalates to the same pass the focus path uses.
        if (pendingFullRefresh.current) {
            pendingFullRefresh.current = false;
            pendingFolders.current.clear();
            await refreshAll();
            return;
        }

        if (pendingFolders.current.size === 0) return;

        const foldersToRefresh = Array.from(pendingFolders.current);

        pendingFolders.current.clear();

        await Promise.all(foldersToRefresh.map((folderPath) => refreshFolder(folderPath)));
    }, [refreshAll, refreshFolder]);

    // Bursts of filesystem changes (an unzip, a checkout) arrive as many
    // events; one refresh pass per burst is enough.
    const { run: scheduleRefresh } = useDebounceFn(
        () => {
            void flushPendingFolders();
        },
        { wait: 150 },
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

    // Renames move directories, and the folder cache is keyed by path. Without
    // this rebase the renamed folder would collapse (its expanded state stays
    // under the old key) and the next full refresh would list a directory that
    // no longer exists.
    useEffect(() => {
        function onEntryRenamed(event: Event) {
            const detail = (event as CustomEvent<{ from: string; to: string }>).detail;

            if (detail === void 0) return;

            const { from, to } = detail;

            pendingFolders.current = new Set(
                Array.from(pendingFolders.current, (folderPath) =>
                    rebasePath(folderPath, from, to),
                ),
            );
            loadingFolders.current = new Set(
                Array.from(loadingFolders.current, (folderPath) =>
                    rebasePath(folderPath, from, to),
                ),
            );

            setFolders((prev) => {
                const next = new Map<string, FolderState>();

                for (const [folderPath, state] of prev) {
                    // Cached children carry their own paths; only descendants of a
                    // renamed folder move with it, until the re-listing lands.
                    //
                    // The entry itself must be dropped instead of rebased: on a
                    // move its new path may already be listed elsewhere (its new
                    // parent, or the root), and keeping the old row under the old
                    // parent would render the same path twice — React then warns
                    // about the duplicate key and leaves an orphaned row behind.
                    const children =
                        state.children === null
                            ? null
                            : state.children
                                  .filter((child) => !isSamePath(child.path, from))
                                  .map((child) => {
                                      if (!isPathInside(child.path, from)) return child;

                                      return { ...child, path: rebasePath(child.path, from, to) };
                                  });

                    next.set(rebasePath(folderPath, from, to), {
                        expanded: state.expanded,
                        children,
                    });
                }

                return next;
            });
        }

        window.addEventListener("ave:entry-renamed", onEntryRenamed);

        return () => window.removeEventListener("ave:entry-renamed", onEntryRenamed);
    }, []);

    // Deleted entries leave their folder cache behind: the key would be listed
    // by the next full refresh (and fail), and cached parent listings would keep
    // rows for an entry that no longer exists.
    useEffect(() => {
        function onEntryRemoved(event: Event) {
            const detail = (event as CustomEvent<{ path: string }>).detail;

            if (detail === void 0) return;

            const { path } = detail;

            const isRemoved = (candidate: string) =>
                isSamePath(candidate, path) || isPathInside(candidate, path);

            pendingFolders.current = new Set(
                Array.from(pendingFolders.current).filter((folderPath) => !isRemoved(folderPath)),
            );
            loadingFolders.current = new Set(
                Array.from(loadingFolders.current).filter((folderPath) => !isRemoved(folderPath)),
            );

            setFolders((prev) => {
                const next = new Map<string, FolderState>();

                for (const [folderPath, state] of prev) {
                    if (isRemoved(folderPath)) continue;

                    const children =
                        state.children === null
                            ? null
                            : state.children.filter((child) => !isRemoved(child.path));

                    next.set(folderPath, { expanded: state.expanded, children });
                }

                return next;
            });
        }

        window.addEventListener("ave:entry-removed", onEntryRemoved);

        return () => window.removeEventListener("ave:entry-removed", onEntryRemoved);
    }, []);

    // Changes made outside the app — in Explorer, an editor or a terminal — are
    // pushed by the backend watcher, so the tree does not have to be reopened.
    // One workspace is watched at a time: the backend replaces the previous
    // watch, and the API serialises the calls so a StrictMode remount cannot
    // leave the last one stopped.
    useEffect(() => {
        if (workspacePath === null) return;

        void watchApi.start(workspacePath).catch((error) => {
            log.error("Failed to watch the workspace:", error);
        });

        return () => {
            void watchApi.stop().catch((error) => {
                log.error("Failed to stop watching the workspace:", error);
            });
        };
    }, [workspacePath]);

    // The watcher emits the parent folders of whatever changed, reusing the
    // paste refresh for the actual re-listing. While the window is in the
    // background the events are only counted: refreshing hidden listings would
    // spend IPC on rows nobody sees, and the backlog is recovered in one pass
    // when focus returns.
    useEffect(() => {
        const unlisten = listen<FsChanged>("fs-changed", (event) => {
            if (!isPageActive()) {
                pendingFullRefresh.current = true;
                return;
            }

            // The watcher could not name the folders it missed (buffer overflow,
            // failed read, vanished root), so the only safe recovery is the full
            // pass, run once the debounce settles with everything else.
            if (event.payload.full) {
                pendingFullRefresh.current = true;
                scheduleRefresh();
                return;
            }

            for (const folderPath of event.payload.folders) {
                pendingFolders.current.add(folderPath);
            }

            scheduleRefresh();
        });

        unlisten.catch((error) => {
            // A browser-only dev session has no Tauri event bridge.
            log.error("Failed to subscribe to filesystem changes:", error);
        });

        return () => {
            void unlisten.then((stop) => stop()).catch(() => {});
        };
    }, [scheduleRefresh]);

    // Focus coming back is the only moment the deferred full refresh is worth
    // its cost. A hidden tab also stops receiving frames, so visibility counts
    // as a focus boundary too.
    useEffect(() => {
        function refreshIfActive() {
            if (!isPageActive() || !pendingFullRefresh.current) return;

            pendingFullRefresh.current = false;
            pendingFolders.current.clear();
            void refreshAll();
        }

        window.addEventListener("focus", refreshIfActive);
        document.addEventListener("visibilitychange", refreshIfActive);

        return () => {
            window.removeEventListener("focus", refreshIfActive);
            document.removeEventListener("visibilitychange", refreshIfActive);
        };
    }, [refreshAll]);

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
                onOpenFile={openFile}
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
