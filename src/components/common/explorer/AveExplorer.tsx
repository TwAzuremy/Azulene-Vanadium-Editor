import "./ave-explorer.scss";
import AveTreeNode from "./AveTreeNode.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveInput from "@/components/ui/input/AveInput";
import { useTranslation } from "react-i18next";
import {
    InputEvent,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import type { RefObject } from "react";
import { flushSync } from "react-dom";
import { useVirtualizer, observeElementOffset } from "@tanstack/react-virtual";
import type { Virtualizer } from "@tanstack/react-virtual";
import { open } from "@tauri-apps/plugin-dialog";
import { basename } from "@tauri-apps/api/path";
import { fsApi } from "@/api/fs";
import type { FileEntry } from "@/types/explorer/fs.ts";
import { log } from "@/log/log.ts";
import { openPath } from "@tauri-apps/plugin-opener";
import AvePopover from "@/components/ui/popover/AvePopover.tsx";
import HistoryEmpTyIll from "@illustrations/history-empty.svg?react";
import WorkspaceEmptyIll from "@illustrations/workspace-empty.svg?react";

type Workspace = {
    path: string;
    name: string;
    entries: FileEntry[];
};

/** One workspace remembered in the history panel. */
type WorkspaceHistoryEntry = {
    path: string;
    name: string;
};

/** `localStorage` key holding the workspace history. */
const WORKSPACE_HISTORY_KEY = "workspace-history";

/** Newest-first cap, so the panel and the stored string stay small. */
const WORKSPACE_HISTORY_LIMIT = 10;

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
 */
function readWorkspaceHistory(): WorkspaceHistoryEntry[] {
    try {
        const raw = localStorage.getItem(WORKSPACE_HISTORY_KEY);

        if (raw === null) return [];

        const parsed: unknown = JSON.parse(raw);

        if (!Array.isArray(parsed)) return [];

        return parsed.filter(isWorkspaceHistoryEntry).slice(0, WORKSPACE_HISTORY_LIMIT);
    } catch (error) {
        log.error("Failed to read the workspace history: ", error);

        return [];
    }
}

function saveWorkspaceHistory(history: WorkspaceHistoryEntry[]) {
    try {
        localStorage.setItem(WORKSPACE_HISTORY_KEY, JSON.stringify(history));
    } catch (error) {
        log.error("Failed to persist the workspace history: ", error);
    }
}

/** Expansion state for one directory, keyed by its absolute path. */
type FolderState = {
    expanded: boolean;
    /** `null` until the first successful listing. */
    children: FileEntry[] | null;
};

/** One rendered tree row: the entry plus its depth for indentation. */
type VisibleNode = {
    node: FileEntry;
    depth: number;
};

/** Row height in CSS pixels, matching `--size-component--sm`. */
const ROW_HEIGHT = 32;

/** Rows mounted past either edge of the viewport. */
const OVERSCAN = 18;

const estimateRowSize = () => ROW_HEIGHT;

/**
 * Coalesces scroll notifications to at most one per animation frame.
 *
 * Dragging the scrollbar can emit several `scroll` events between two paints.
 * Without this, each event can flush a React range update, and the range
 * rendering falls behind the thumb (visible blank gaps). One update per frame
 * keeps the mounted range in step with the offset that is about to be painted.
 */
function observeElementOffsetOnFrame(
    instance: Virtualizer<HTMLDivElement, HTMLDivElement>,
    cb: (offset: number, isScrolling: boolean) => void,
) {
    let frame = 0;
    let pending: { offset: number; isScrolling: boolean } | null = null;

    const stop = observeElementOffset(instance, (offset, isScrolling) => {
        pending = { offset, isScrolling };

        if (frame !== 0) return;

        frame = window.requestAnimationFrame(() => {
            frame = 0;

            const next = pending;
            pending = null;

            if (next) cb(next.offset, next.isScrolling);
        });
    });

    return () => {
        if (frame !== 0) {
            window.cancelAnimationFrame(frame);
            frame = 0;
        }

        pending = null;
        stop?.();
    };
}

/**
 * Flattens the expanded tree into the linear list the virtualizer renders.
 *
 * The tree is no longer made of nested DOM containers: every visible entry gets
 * one row, and only the rows reported by the virtualizer are mounted. Order and
 * indentation are derived from the depth passed down during this walk.
 */
function flattenTree(
    entries: FileEntry[],
    folders: Map<string, FolderState>,
    depth = 0,
    rows: VisibleNode[] = [],
): VisibleNode[] {
    for (const entry of entries) {
        rows.push({ node: entry, depth });

        if (!entry.isFolder) continue;

        const state = folders.get(entry.path);
        if (state?.expanded && state.children) {
            flattenTree(state.children, folders, depth + 1, rows);
        }
    }

    return rows;
}

type AveFileListProps = {
    scrollRef: RefObject<HTMLDivElement | null>;
    rows: VisibleNode[];
    folders: Map<string, FolderState>;
    onToggle: (node: FileEntry) => void;
    /**
     * Whether a workspace is open. Without one the list shows a placeholder
     * instead of the virtualized container, which has nothing to virtualize.
     */
    hasWorkspace: boolean;
    /** Opens the workspace picker, like the header's workspace control does. */
    onOpenWorkspace: () => void;
};

/**
 * Virtualized viewport of the flattened tree.
 *
 * Kept separate from {@link AveExplorer} on purpose: the virtualizer updates
 * while scrolling, and rendering the header, input and workspace controls each
 * time only adds work to the scroll loop.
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
    hasWorkspace,
    onOpenWorkspace,
}: AveFileListProps) {
    const getScrollElement = useCallback(() => scrollRef.current, [scrollRef]);
    const getItemKey = useCallback(
        (index: number) => rows[index]?.node.path ?? `row-${index}`,
        [rows],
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
        <div className="file-list" ref={scrollRef}>
            {hasWorkspace ? (
                // `containerRef` owns the inner height; do not also render it.
                <div className="file-list__inner" ref={virtualizer.containerRef}>
                    {virtualizer.getVirtualItems().map((virtualRow) => {
                        const row = rows[virtualRow.index];

                        return (
                            <div
                                key={virtualRow.key}
                                className="file-list__row"
                                data-key={String(virtualRow.key)}
                                ref={registerRow}
                            >
                                <AveTreeNode
                                    node={row.node}
                                    depth={row.depth}
                                    isExpanded={folders.get(row.node.path)?.expanded ?? false}
                                    onToggle={onToggle}
                                />
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="file-list__empty" onClick={onOpenWorkspace}>
                    <WorkspaceEmptyIll className={"file-list__empty__icon"} />
                    <AveText tKey={"explorer.workspace.empty"} canSelect={false} />
                </div>
            )}
        </div>
    );
}

const AveExplorer = () => {
    const { t } = useTranslation();
    const [workspace, setWorkspace] = useState<Workspace | null>(null);
    const [folders, setFolders] = useState<Map<string, FolderState>>(() => new Map());
    // Read during the first render: the history panel must not paint empty and
    // then fill in one frame later.
    const [history, setHistory] = useState<WorkspaceHistoryEntry[]>(readWorkspaceHistory);

    const scrollRef = useRef<HTMLDivElement>(null);
    // Guards against a second request for a folder that is still loading.
    const loadingFolders = useRef<Set<string>>(new Set());

    // Mirrors the in-memory history into `localStorage` on every change, so the
    // rendered panel and the stored copy can never drift apart.
    useEffect(() => {
        saveWorkspaceHistory(history);
    }, [history]);

    /**
     * Moves `entry` to the front of the history, so the panel reads newest
     * first and re-opening a workspace does not leave a duplicate behind.
     */
    const rememberWorkspace = useCallback((entry: WorkspaceHistoryEntry) => {
        setHistory((previous) => {
            const rest = previous.filter((item) => item.path !== entry.path);

            return [entry, ...rest].slice(0, WORKSPACE_HISTORY_LIMIT);
        });
    }, []);

    /** Empties the history; the `useEffect` above clears the stored copy too. */
    const clearWorkspaceHistory = useCallback(() => setHistory([]), []);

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
        rememberWorkspace({ path, name });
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
            <header className={"ave-explorer__header"}>
                <div
                    className={"ave-explorer__workspace"}
                    onClick={() => {
                        void getWorkspaceFileList();
                    }}
                >
                    <AveIcon name={"workspace"} size={"small"} />
                    <span className={"ave-explorer__workspace--name"}>
                        {workspace?.name ?? t("explorer.workspace")}
                    </span>
                </div>
                <AveTooltip tip={<AveText tKey={"explorer.open-on-disk"} />} placement={"bottom"}>
                    <AveButton
                        icon={<AveIcon name={"hard-drive"} size={"small"} />}
                        size={"small"}
                        disabled={!workspace}
                        onClick={openFolderInSysDrive}
                    />
                </AveTooltip>
                <AveDivider direction={"vertical"} />
                <AvePopover placement={"right"} alignment={"start"}>
                    <AvePopover.Content>
                        <AveTooltip tip={<AveText tKey={"explorer.history"} />} placement={"bottom"}>
                            <AveButton icon={<AveIcon name={"history"} size={"small"} />} size={"small"} />
                        </AveTooltip>
                    </AvePopover.Content>
                    <AvePopover.Trigger>
                        <div className={"history-ws"}>
                            <header className={"history-ws__header"}>
                                <h4 className={"history-ws__title"}>
                                    <AveText tKey={"explorer.history"} canSelect={false} />
                                </h4>
                                <AveButton
                                    className={"history-ws__clear"}
                                    icon={<AveIcon name={"clear"} size={"small"} />}
                                    text={<AveText tKey={"explorer.history.clear"} />}
                                    variant={"primary"}
                                    size={"small"}
                                    onClick={clearWorkspaceHistory}
                                />
                            </header>
                            <AveDivider />
                            <div className={"history-ws__list"}>
                                {history.length === 0 ? (
                                    <div className={"history-ws__list--empty"}>
                                        <HistoryEmpTyIll className="history-ws__list--empty__icon" />
                                        <AveText tKey={"explorer.history.empty"} canSelect={false} />
                                    </div>
                                ) : (
                                    history.map((item) => (
                                        <div
                                            key={item.path}
                                            className={"history-ws__item"}
                                            onClick={() => {
                                                // Switching to the same workspace is
                                                // harmless: it just re-lists the root.
                                                void getWorkspaceFileList(item.path);
                                            }}
                                        >
                                            <AveIcon name={"folder"} size={"medium"} />
                                            <h4 className={"history-ws__item--name"}>
                                                {item.name}
                                            </h4>
                                            <p
                                                className={"history-ws__item--path"}
                                                title={item.path}
                                            >
                                                {item.path}
                                            </p>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </AvePopover.Trigger>
                </AvePopover>
            </header>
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
                hasWorkspace={workspace !== null}
                onOpenWorkspace={() => {
                    void getWorkspaceFileList();
                }}
            />
        </div>
    );
};

export default AveExplorer;
