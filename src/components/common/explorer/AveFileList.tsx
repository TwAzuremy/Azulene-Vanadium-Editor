import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { flushSync } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Virtualizer } from "@tanstack/react-virtual";
import AveTreeNode from "./AveTreeNode.tsx";
import AveText from "@ui/text/AveText.tsx";
import WorkspaceEmptyIll from "@illustrations/workspace-empty.svg?react";
import SearchEmptyIll from "@illustrations/search-empty.svg?react";
import type { FileEntry } from "@/types/explorer/fs.ts";
import type { FolderState, VisibleNode } from "@/types/explorer/workspace.ts";
import {
    OVERSCAN,
    estimateRowSize,
    observeElementOffsetOnFrame,
} from "@features/explorer/virtualizer.ts";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import { useTabStore } from "@/stores/tab.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import { useContextMenuProvider } from "@/stores/contextMenu.ts";
import { useFileClipboardStore } from "@/stores/fileClipboard.ts";
import { useRenameStore } from "@/stores/rename.ts";
import { useCreateStore } from "@/stores/create.ts";
import { useDragStore } from "@/stores/drag.ts";
import { notification } from "@/stores/notification.ts";
import { IpcError } from "@/ipc/error.ts";
import { fsApi } from "@/api/fs.ts";
import { confirmDialog } from "@ui/confirm-dialog/confirmDialog.tsx";
import { log } from "@/log/log.ts";
import { validateEntryName } from "@features/explorer/entryName.ts";
import { canMoveEntry, isSamePath, parentFolder } from "@features/explorer/pathUtils.ts";
import FileMenu from "@layout/context-menu/FileMenu.tsx";
import { useTranslation } from "react-i18next";

type AveFileListProps = {
    scrollRef: RefObject<HTMLDivElement | null>;
    rows: VisibleNode[];
    folders: Map<string, FolderState>;
    onToggle: (node: FileEntry) => void;
    /** Opens a clicked file as a tab; folders are left to `onToggle`. */
    onOpenFile: (node: FileEntry) => void;
    /**
     * Matches of the active file search, or `null` while the search box is
     * empty and the workspace tree is shown instead.
     *
     * Non-empty results replace the tree; an empty array means the search
     * matched nothing and gets its own placeholder.
     */
    searchResults: FileEntry[] | null;
    /**
     * Whether a workspace is open. Without one the list shows a placeholder
     * instead of the virtualized container, which has nothing to virtualize.
     */
    hasWorkspace: boolean;
    /** Opens the workspace picker, like the header's workspace control does. */
    onOpenWorkspace: () => void;
};

/**
 * Notification key for a name conflict, or `null` when the failure is something
 * else.
 *
 * The backend reports which kind of entry owns the name, so the toast can say
 * whether a file or a folder is in the way.
 */
function conflictKey(error: unknown): string | null {
    if (!(error instanceof IpcError)) return null;

    if (error.is("AlreadyExistsFile")) return "ave.notification.entry-name.exists-file";
    if (error.is("AlreadyExistsFolder")) return "ave.notification.entry-name.exists-folder";

    return null;
}

/**
 * Virtualized viewport of the flattened tree.
 *
 * Kept apart from the explorer itself on purpose: the virtualizer updates while
 * scrolling, and rendering the header, input and workspace controls each time
 * only adds work to the scroll loop.
 *
 * `directDomUpdates` writes row transforms and the sizer height straight to the
 * DOM while the visible range is unchanged, so scrolling does not commit a
 * React render per frame.
 */
function AveFileList({
    scrollRef,
    rows,
    folders,
    onToggle,
    onOpenFile,
    searchResults,
    hasWorkspace,
    onOpenWorkspace,
}: AveFileListProps) {
    const getScrollElement = useCallback(() => scrollRef.current, [scrollRef]);
    const getItemKey = useCallback(
        (index: number) => rows[index]?.node.path ?? `row-${index}`,
        [rows],
    );

    // Tabs are identified by absolute path (see `stores/tab.ts`), so the
    // active tab id is exactly the row path to highlight.
    const activeTabId = useTabStore((state) => state.activeTabId);

    // Cut rows are dimmed until the pending move is pasted (or superseded).
    const cutPaths = useFileClipboardStore((state) => state.cutPaths);

    // Rename state lives in a store, not in the row: the virtualizer unmounts
    // rows while scrolling, and the editor must survive that.
    const renamingPath = useRenameStore((state) => state.renamingPath);
    const stopRename = useRenameStore((state) => state.stopRename);
    const renameTabPath = useTabStore((state) => state.renamePath);
    const openTab = useTabStore((state) => state.openTab);

    // A creation is the same inline editor over a row that has no file behind
    // it yet; the draft records where the entry will go and whether it is a
    // file or a folder.
    const draft = useCreateStore((state) => state.draft);
    const cancelCreate = useCreateStore((state) => state.cancelCreate);
    const { t } = useTranslation();

    // Dropping on the blank area means "the workspace root"; the store marks it
    // with a `null` path so it cannot be confused with a row that is not hovered.
    const rootPath = useWorkspaceStore((state) => state.workspace?.path ?? null);
    const rootTarget = useDragStore((state) => state.target !== null && state.target.path === null);

    /**
     * Commits a rename and makes every surface follow the entry's new path.
     *
     * Lives here rather than in the row because it needs the tab store, the
     * toast layer and the explorer refresh event; the row owns only the draft.
     * Resolves `false` when the name is rejected, which keeps the input open
     * for a correction.
     */
    const handleRename = useCallback(
        async (node: FileEntry, nextName: string): Promise<boolean> => {
            if (validateEntryName(nextName) !== null) {
                notification.warning(t("ave.notification.entry-name.invalid"));
                return false;
            }

            try {
                const nextPath = await fsApi.rename(node.path, nextName);

                // Tab ids are paths: rebase before anything reads them, or the
                // tab bar and the breadcrumb would keep pointing at the old one.
                renameTabPath(node.path, nextPath, nextName);

                // The explorer caches folders by path; it listens for this event
                // to move that cache under the new path before refreshing.
                window.dispatchEvent(
                    new CustomEvent("ave:entry-renamed", {
                        detail: { from: node.path, to: nextPath },
                    }),
                );

                window.dispatchEvent(
                    new CustomEvent("ave:files-changed", {
                        detail: { folders: [parentFolder(node.path)] },
                    }),
                );
                stopRename();
                return true;
            } catch (error) {
                log.error(`Failed to rename ${node.path}:`, error);

                // A taken name is a correction, not a failure: the inline
                // editor stays open and the toast names what is in the way.
                const conflict = conflictKey(error);

                if (conflict !== null) notification.warning(t(conflict));
                else notification.error(t("ave.notification.rename.failed"));

                return false;
            }
        },
        [renameTabPath, stopRename, t],
    );

    /**
     * Commits the draft row by creating the entry on disk.
     *
     * The destination and the kind live in the create store, which the row does
     * not see; the row only owns the draft name. Resolves `false` on a rejected
     * name or a failed create, which keeps the input editable for a correction.
     */
    const handleCreate = useCallback(
        async (nextName: string): Promise<boolean> => {
            const current = useCreateStore.getState().draft;

            if (current === null) return false;

            if (validateEntryName(nextName) !== null) {
                notification.warning(t("ave.notification.entry-name.invalid"));
                return false;
            }

            try {
                const nextPath = await fsApi.create(
                    current.parentPath,
                    nextName,
                    current.kind === "folder",
                );
                cancelCreate();

                // A new file is what the user wants to work on next, so it opens
                // in a tab like VS Code; a folder only shows up in the tree.
                if (current.kind === "file") openTab(nextPath, nextName);

                window.dispatchEvent(
                    new CustomEvent("ave:files-changed", {
                        detail: { folders: [current.parentPath] },
                    }),
                );

                return true;
            } catch (error) {
                log.error(`Failed to create ${nextName} in ${current.parentPath}:`, error);

                // Same as a rename: a taken name keeps the draft editable.
                const conflict = conflictKey(error);

                if (conflict !== null) notification.warning(t(conflict));
                else notification.error(t("ave.notification.create.failed"));

                return false;
            }
        },
        [cancelCreate, openTab, t],
    );

    /**
     * Moves an entry into another folder, asking first about same-name files.
     *
     * The plan is read before anything is written: folders merge silently, so
     * only a file that would be replaced needs consent, and one prompt covers
     * every conflict of that move. The move itself rebases open tabs and tells
     * the explorer which folders to re-list.
     */
    const handleMove = useCallback(
        async (source: string, destination: string): Promise<void> => {
            const name = source.split(/[\\/]/).at(-1) ?? source;

            try {
                const plan = await fsApi.planMove(source, destination);

                // Dropped where it already is: the backend reports the entry as
                // its own target, and nothing needs to change.
                if (isSamePath(plan.target, source)) return;

                let overwrite = false;

                if (plan.conflicts.length > 0) {
                    const content =
                        plan.conflicts.length === 1
                            ? t("ave.confirm-dialog.overwrite.file", {
                                  name: plan.conflicts[0].split(/[\\/]/).at(-1) ?? name,
                              })
                            : t("ave.confirm-dialog.overwrite.folder", {
                                  count: plan.conflicts.length,
                              });

                    overwrite = await confirmDialog({
                        title: t("ave.confirm-dialog.overwrite.title"),
                        content,
                        highlight: "cancel",
                        danger: "confirm",
                        closable: false,
                        confirmText: t("ave.confirm-dialog.overwrite.action"),
                    });

                    if (!overwrite) return;
                }

                const result = await fsApi.move(source, destination, overwrite);

                // Tab ids are paths: rebase before anything reads them, or the
                // tab bar and the breadcrumb would keep pointing at the old one.
                renameTabPath(source, result.target, name);

                window.dispatchEvent(
                    new CustomEvent("ave:entry-renamed", {
                        detail: { from: source, to: result.target },
                    }),
                );

                window.dispatchEvent(
                    new CustomEvent("ave:files-changed", {
                        detail: { folders: result.folders },
                    }),
                );
            } catch (error) {
                log.error(`Failed to move ${source} to ${destination}:`, error);
                notification.error(t("ave.notification.move.failed"));
            }
        },
        [renameTabPath, t],
    );

    // The blank area of the list is the workspace root. Rows handle their own
    // drops and stop propagation, so an event that still names a row here lost
    // that row's validity check and must not turn into a root drop.
    const blankArea = useCallback((event: React.DragEvent<HTMLDivElement>): boolean => {
        return event.target instanceof Element && event.target.closest(".file-list__row") !== null;
    }, []);

    const handleRootDragOver = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
            const source = useDragStore.getState().draggingPath;
            if (source === null || rootPath === null || blankArea(event)) return;
            if (!canMoveEntry(source, rootPath)) return;

            event.preventDefault();
            event.dataTransfer.dropEffect = "move";

            const current = useDragStore.getState().target;
            if (current === null || current.path !== null) {
                useDragStore.getState().hover({ path: null });
            }
        },
        [blankArea, rootPath],
    );

    const handleRootDragLeave = useCallback((event: React.DragEvent<HTMLDivElement>) => {
        // Moving between the list's own children is not leaving it.
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;

        const current = useDragStore.getState().target;
        if (current !== null && current.path === null) {
            useDragStore.getState().hover(null);
        }
    }, []);

    const handleRootDrop = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
            const source =
                useDragStore.getState().draggingPath ??
                (event.dataTransfer.getData("application/x-ave-entry") || null);
            if (source === null || rootPath === null || blankArea(event)) return;
            if (!canMoveEntry(source, rootPath)) return;

            event.preventDefault();
            useDragStore.getState().endDrag();
            void handleMove(source, rootPath);
        },
        [blankArea, handleMove, rootPath],
    );

    // Rows opt into the custom menu through `data-context-menu="enable"` on
    // `file-list__inner`; this provider only decides *which* menu those
    // right-clicks show. Placeholders and the scroll container stay opted out.
    // The menu receives the render api (with `close`) rather than the match
    // context: the row it acts on is derived from `target` inside the menu.
    useContextMenuProvider(
        (context) => context.target.closest(".file-list__inner") !== null,
        () => (api) => <FileMenu target={api.target} close={api.close} />,
    );

    // Bumped only to force a synchronous commit when the rendered range has
    // fallen too far behind the scroll offset.
    const [, setTick] = useState(0);
    const renderedRangeStart = useRef<number | null>(null);

    const handleChange = useCallback(
        (instance: Virtualizer<HTMLDivElement, HTMLDivElement>, sync: boolean) => {
            const range = instance.range;
            if (!range) return;

            const renderedStart = renderedRangeStart.current;

            if (!sync || renderedStart === null) return;

            // Small moves stay inside the overscan window and can render on
            // React's normal schedule. Once the committed range is further
            // behind than that window, a scrollbar jump would paint blank rows,
            // so flush the pending update before this frame paints.
            if (Math.abs(range.startIndex - renderedStart) > OVERSCAN) {
                flushSync(() => setTick((tick) => tick + 1));
            }
        },
        [],
    );

    const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
        count: rows.length,
        getScrollElement,
        estimateSize: estimateRowSize,
        overscan: OVERSCAN,
        getItemKey,
        // Scroll-only updates are written straight to the DOM (row transforms
        // and the sizer height) instead of re-rendering every visible row.
        directDomUpdates: true,
        // Small range changes render asynchronously; `handleChange` flushes
        // only when the rendered range falls outside the overscan window.
        useFlushSync: false,
        observeElementOffset: observeElementOffsetOnFrame,
        onChange: handleChange,
    });

    useLayoutEffect(() => {
        // Remember the range that was actually committed; async scroll renders
        // may leave `virtualizer.range` ahead of the DOM.
        renderedRangeStart.current = virtualizer.range?.startIndex ?? null;
    });

    // The draft row of a creation can be outside the rendered range — a new
    // entry at the workspace root while the list is scrolled to the bottom, for
    // instance. It only mounts (and can take the focus) once scrolled into the
    // window, so the view is brought to it exactly once per draft.
    const scrolledDraftId = useRef<number | null>(null);

    useLayoutEffect(() => {
        if (draft === null || scrolledDraftId.current === draft.id) return;

        const index = rows.findIndex((row) => row.node.path === draft.path);

        if (index < 0) return;

        scrolledDraftId.current = draft.id;
        virtualizer.scrollToIndex(index, { align: "auto" });
    }, [draft, rows, virtualizer]);

    /**
     * Registers a row element for direct positioning.
     *
     * `measureElement` is deliberately not used: rows have a fixed height, so
     * there is nothing to measure, and it would attach a ResizeObserver to
     * every mounted row. Direct positioning only needs the element cache.
     */
    const registerRow = useCallback(
        (element: HTMLDivElement | null) => {
            if (!element) return;

            const key = element.dataset.key;
            if (key === undefined) return;

            virtualizer.elementsCache.set(key, element);

            return () => {
                // A replacement node for the same key must not be evicted by
                // the previous node's cleanup.
                if (virtualizer.elementsCache.get(key) === element) {
                    virtualizer.elementsCache.delete(key);
                }
            };
        },
        [virtualizer],
    );

    return (
        <AveScrollContainer className="file-list" ref={scrollRef} horizontal={false} fade={true}>
            {/*
              Every branch is keyed: all three render a bare `<div>` in the same
              slot, so React would otherwise reuse one DOM node across states.
              `containerRef` writes the sizer's height as an inline style, and a
              reused node would carry that height into the empty placeholders.
            */}
            {searchResults === null && !hasWorkspace ? (
                <div key="workspace-empty" className="file-list__empty" onClick={onOpenWorkspace}>
                    <WorkspaceEmptyIll className={"file-list__empty__icon"} />
                    <AveText tKey={"ave.explorer.file-list.workspace-empty"} canSelect={false} />
                </div>
            ) : searchResults !== null && searchResults.length === 0 ? (
                // A query is running and matched nothing; styled by the search UI.
                <div key="search-empty" className={"file-search__empty"}>
                    <SearchEmptyIll className={"file-search__empty__icon"} />
                    <AveText tKey={"ave.explorer.file-list.search-empty"} canSelect={false} />
                </div>
            ) : (
                // `containerRef` owns the inner height; do not also render it.
                <div
                    key="rows"
                    className="file-list__inner"
                    ref={virtualizer.containerRef}
                    data-context-menu="enable"
                    data-drop-target={rootTarget || undefined}
                    onDragOver={handleRootDragOver}
                    onDragLeave={handleRootDragLeave}
                    onDrop={handleRootDrop}
                >
                    {virtualizer.getVirtualItems().map((virtualRow) => {
                        const row = rows[virtualRow.index];
                        const isDraft = draft !== null && draft.path === row.node.path;

                        return (
                            <div
                                key={virtualRow.key}
                                className={
                                    isDraft
                                        ? "file-list__row file-list__row--draft"
                                        : "file-list__row"
                                }
                                data-key={String(virtualRow.key)}
                                ref={registerRow}
                            >
                                {/* Folders never open as tabs, so only a file can match the active tab. */}
                                <AveTreeNode
                                    node={row.node}
                                    depth={row.depth}
                                    isExpanded={folders.get(row.node.path)?.expanded ?? false}
                                    active={
                                        !row.node.isFolder &&
                                        activeTabId !== null &&
                                        isSamePath(row.node.path, activeTabId)
                                    }
                                    cut={cutPaths.includes(row.node.path)}
                                    renaming={renamingPath === row.node.path}
                                    creating={isDraft}
                                    onRename={handleRename}
                                    onRenameCancel={stopRename}
                                    onCreate={handleCreate}
                                    onCreateCancel={cancelCreate}
                                    onMove={handleMove}
                                    onToggle={onToggle}
                                    onOpen={onOpenFile}
                                />
                            </div>
                        );
                    })}
                </div>
            )}
        </AveScrollContainer>
    );
}

export default AveFileList;
