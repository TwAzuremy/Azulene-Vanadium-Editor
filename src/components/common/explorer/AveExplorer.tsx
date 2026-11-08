import "./ave-explorer.scss";
import AveInput from "@/components/ui/input/AveInput";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { useTranslation } from "react-i18next";
import type { InputEvent } from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { basename } from "@tauri-apps/api/path";
import { openPath } from "@tauri-apps/plugin-opener";
import { fsApi } from "@/api/fs";
import type { FileEntry } from "@/types/explorer/fs.ts";
import type { FolderState, Workspace } from "@/types/explorer/workspace.ts";
import { log } from "@/log/log.ts";
import AveExplorerHeader from "./AveExplorerHeader.tsx";
import AveFileList from "./AveFileList.tsx";
import { flattenTree } from "./flattenTree.ts";
import { useWorkspaceHistory } from "./useWorkspaceHistory.ts";
import { useTabStore } from "@/stores/tab.ts";

const AveExplorer = () => {
    const { t } = useTranslation();
    const [workspace, setWorkspace] = useState<Workspace | null>(null);
    const [folders, setFolders] = useState<Map<string, FolderState>>(() => new Map());
    const { history, remember, clear } = useWorkspaceHistory();
    const openTab = useTabStore((state) => state.openTab);

    const scrollRef = useRef<HTMLDivElement>(null);
    // Guards against a second request for a folder that is still loading.
    const loadingFolders = useRef<Set<string>>(new Set());

    const rows = useMemo(
        () => flattenTree(workspace?.entries ?? [], folders),
        [workspace, folders],
    );

    // TODO: Test debounce and the operation during Pinyin input.
    function onInput(e: InputEvent<HTMLInputElement>) {
        const el: HTMLInputElement = e.currentTarget;

        console.log("onInput: ", el.value);
    }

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

                // `null` means the dialog was cancelled: keep the current workspace.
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
            <AveInput
                size={"small"}
                icon={<AveIcon name={"search"} size={"small"} />}
                placeholder={t("placeholder.search")}
                onInput={onInput}
            />
            <AveDivider />
            <AveFileList
                scrollRef={scrollRef}
                rows={rows}
                folders={folders}
                onToggle={toggleFolder}
                onOpenFile={(node) => {
                    openTab(node.name);
                }}
                hasWorkspace={workspace !== null}
                onOpenWorkspace={() => {
                    void getWorkspaceFileList();
                }}
            />
        </div>
    );
};

export default AveExplorer;
