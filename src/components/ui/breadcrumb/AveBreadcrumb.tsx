import "./ave-breadcrumb.scss";
import React, {
    Fragment,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import FileIcon from "@icons/file.svg?react";
import FolderIcon from "@icons/folder-close.svg?react";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { fsApi } from "@/api/fs.ts";
import { log } from "@/log/log.ts";
import { useTabStore } from "@/stores/tab.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import type { FileEntry } from "@/types/explorer/fs.ts";

/** One segment of the rendered path. */
export type AveBreadcrumbItem = {
    /** Folder or file name shown to the user. */
    name: string;

    /**
     * Absolute path of that folder or file, used to list it when clicked.
     * Separators are unified to `/` so every segment can be compared and
     * joined the same way, whatever platform the path came from.
     */
    path: string;
};

/** What the breadcrumb needs from the active tab. */
type BreadcrumbFile = {
    name: string;
    path: string;
};

/**
 * `AveBreadcrumb` renders the path of the active file, from the workspace root
 * down to the file name.
 *
 * Clicking a folder segment opens a panel with that folder's children, loaded
 * before the panel becomes visible so its transition runs against the final
 * content. Picking a folder from the panel keeps it open on that folder; picking
 * a file opens it in a tab and returns the breadcrumb to the active file.
 *
 * Native `<div>` attributes are forwarded to the root element; `className` is
 * **merged** with `ave-breadcrumb`.
 */
export type AveBreadcrumbProps = React.HTMLAttributes<HTMLDivElement>;

/**
 * Unifies separators so Windows (`C:\a\b`) and POSIX (`/a/b`) paths can share
 * the same comparison and splitting code, and drops a trailing separator so a
 * root and a file inside it cannot disagree about their prefix.
 */
function normalizePath(path: string): string {
    const unified = path.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
    return unified.length > 1 ? unified.replace(/\/$/, "") : unified;
}

/** Splits a normalized path into its segments (`C:/a/b` → `["C:", "a", "b"]`). */
function pathSegments(path: string): string[] {
    return path.split("/").filter(Boolean);
}

/** Label of a folder while the user browses it: its last path segment. */
function pathName(path: string): string {
    const segments = pathSegments(normalizePath(path));
    return segments[segments.length - 1] ?? path;
}

/**
 * Builds the visible path from the workspace root to the active file.
 *
 * - no workspace and no file → no path, so the component renders nothing;
 * - workspace, no file → just the workspace folder;
 * - file inside the workspace → the workspace name, then one segment per
 *   folder, ending with the file;
 * - file outside the workspace (or no workspace at all) → its parent folder,
 *   then the file, so the path never starts with a folder that is not on
 *   screen.
 *
 * Containment is checked case-insensitively and on a segment boundary:
 * `C:\work` must not claim `C:\workspace\a.ts` as its own.
 */
function buildBreadcrumbItems(
    workspace: { name: string; path: string } | null,
    file: BreadcrumbFile | null,
): AveBreadcrumbItem[] {
    if (workspace !== null && file !== null) {
        const root = normalizePath(workspace.path);
        const filePath = normalizePath(file.path);
        const prefix = root.endsWith("/") ? root : `${root}/`;
        const inside =
            filePath.toLowerCase() === root.toLowerCase() ||
            filePath.toLowerCase().startsWith(prefix.toLowerCase());

        if (inside) {
            const items: AveBreadcrumbItem[] = [{ name: workspace.name, path: root }];
            let current = root;

            for (const segment of pathSegments(filePath.slice(prefix.length))) {
                current = current.endsWith("/") ? `${current}${segment}` : `${current}/${segment}`;
                items.push({ name: segment, path: current });
            }

            return items;
        }
    }

    if (workspace !== null && file === null) {
        return [{ name: workspace.name, path: normalizePath(workspace.path) }];
    }

    if (file !== null) {
        const filePath = normalizePath(file.path);
        const segments = pathSegments(filePath);
        const name = segments[segments.length - 1] ?? file.name;
        const items: AveBreadcrumbItem[] = [];

        // A file at a drive or filesystem root has no parent folder to name.
        if (segments.length > 1) {
            items.push({
                name: segments[segments.length - 2],
                path: filePath.slice(0, filePath.length - name.length - 1),
            });
        }

        items.push({ name, path: filePath });
        return items;
    }

    return [];
}

function AveBreadcrumb({ className, ...props }: AveBreadcrumbProps) {
    const workspace = useWorkspaceStore((state) => state.workspace);
    const activeTab = useTabStore(
        (state) => state.tabs.find((tab) => tab.id === state.activeTabId) ?? null,
    );
    const openTab = useTabStore((state) => state.openTab);

    /**
     * Folder whose children are listed in the panel, or `null` while the
     * breadcrumb simply follows the active tab. Set when the user drills into a
     * folder from the list; the visible path then ends at that folder.
     */
    const [browsedPath, setBrowsedPath] = useState<string | null>(null);

    /** Folder the panel currently belongs to; `null` while the panel is closed. */
    const [menuPath, setMenuPath] = useState<string | null>(null);

    const [entries, setEntries] = useState<FileEntry[]>([]);
    const [menuOpen, setMenuOpen] = useState(false);

    /**
     * Only the newest listing may fill the panel: a slow reply for a folder the
     * user already left must not overwrite (or reopen) the current one.
     */
    const loadIdRef = useRef(0);

    const items = useMemo(
        () =>
            browsedPath === null
                ? buildBreadcrumbItems(workspace, activeTab)
                : buildBreadcrumbItems(workspace, {
                      name: pathName(browsedPath),
                      path: browsedPath,
                  }),
        [activeTab, browsedPath, workspace],
    );

    // Opening a file elsewhere (tree, list, tab bar) ends the browsing session:
    // the path follows that file again instead of keeping the folder on screen.
    useEffect(() => {
        setBrowsedPath(null);
        setMenuOpen(false);
    }, [activeTab?.path]);

    /**
     * Lists `path` and opens the panel once the rows are in place: `data-open`
     * and the children land in the same commit, so the row transition plays
     * against the final content. An empty folder leaves the panel closed rather
     * than showing an empty floating box.
     */
    const openFolder = useCallback((path: string) => {
        const loadId = loadIdRef.current + 1;
        loadIdRef.current = loadId;

        setMenuOpen(false);
        setMenuPath(path);
        setEntries([]);

        void (async () => {
            try {
                const listing = await fsApi.list(path);
                if (loadIdRef.current !== loadId) return;

                setEntries(listing);
                setMenuOpen(listing.length > 0);
            } catch (error) {
                if (loadIdRef.current !== loadId) return;
                log.error(`Failed to read the breadcrumb folder: ${path}`, error);
            }
        })();
    }, []);

    // Opening is owned by `openFolder`, which waits for the listing; only the
    // close requests (outside press, clicking the segment again) are applied. The
    // path check keeps a stale request from a segment the user already left from
    // closing the panel of the folder they just opened.
    const handlePopoverOpenChange = useCallback(
        (path: string, next: boolean) => {
            if (!next && menuPath === path) setMenuOpen(false);
        },
        [menuPath],
    );

    const handleSegmentClick = useCallback(
        (item: AveBreadcrumbItem) => {
            if (menuOpen && menuPath === item.path) {
                setMenuOpen(false);
                return;
            }

            openFolder(item.path);
        },
        [menuOpen, menuPath, openFolder],
    );

    const handleEntryClick = useCallback(
        (entry: FileEntry) => {
            setMenuOpen(false);

            if (entry.isFolder) {
                setBrowsedPath(entry.path);
                return;
            }

            setBrowsedPath(null);
            openTab(entry.path, entry.name);
        },
        [openTab],
    );

    /** `AveScrollContainer` exposes the scrolling viewport, not its root. */
    const pathRef = useRef<HTMLDivElement>(null);

    // The file name is the part that matters, so a path wider than the footer
    // opens at its end instead of hiding the current file behind the root.
    useLayoutEffect(() => {
        const viewport = pathRef.current;
        if (viewport === null) return;
        viewport.scrollLeft = viewport.scrollWidth;
    }, [items]);

    if (items.length === 0) return null;

    // Only the last segment can be a file, and only when the user has not
    // drilled into a folder: a file has no children, so it gets no panel.
    const isFileItem = browsedPath === null && activeTab !== null;

    return (
        <div {...props} className={combinedClassName("ave-breadcrumb", className)}>
            <AveIcon aria-hidden={true} name={"breadcrumb"} size={"small"} />
            <AveScrollContainer
                className={"ave-breadcrumb__path"}
                vertical={false}
                scrollbar={false}
                ref={pathRef}
            >
                {items.map((item, index) => {
                    const isLast = index === items.length - 1;
                    const isOpen = menuOpen && menuPath === item.path;

                    // Only the last segment can be a file, and only while the user
                    // has not drilled into a folder: a file has no children, so it
                    // gets no popover.
                    const isFile = isFileItem && isLast;

                    return (
                        <Fragment key={item.path}>
                            {index > 0 ? (
                                <AveIcon aria-hidden={true} name={"right"} size={"small"} />
                            ) : null}
                            {isFile ? (
                                <span className={"ave-breadcrumb__item"} aria-current={"page"}>
                                    {item.name}
                                </span>
                            ) : (
                                <AvePopover
                                    strategy={"fixed"}
                                    placement={"top"}
                                    alignment={"start"}
                                    open={isOpen}
                                    onOpenChange={(next) =>
                                        handlePopoverOpenChange(item.path, next)
                                    }
                                >
                                    <AvePopover.Content>
                                        <button
                                            type={"button"}
                                            className={"ave-breadcrumb__item"}
                                            aria-current={isLast ? "page" : undefined}
                                            aria-expanded={isOpen}
                                            onClick={() => handleSegmentClick(item)}
                                        >
                                            {item.name}
                                        </button>
                                    </AvePopover.Content>
                                    <AvePopover.Trigger>
                                        <div className={"ave-breadcrumb__fixed--container"}>
                                            <AveScrollContainer
                                                className={"ave-breadcrumb__list"}
                                                horizontal={false}
                                                style={
                                                    {
                                                        "--ave-breadcrumb-list-rows":
                                                            menuPath === item.path ? entries.length : 0,
                                                    } as React.CSSProperties
                                                }
                                            >
                                                {(menuPath === item.path ? entries : []).map(
                                                    (entry) => (
                                                        <div
                                                            key={entry.path}
                                                            className={"ave-breadcrumb__entry"}
                                                            data-kind={
                                                                entry.isFolder ? "folder" : "file"
                                                            }
                                                            data-active={String(
                                                                !entry.isFolder &&
                                                                entry.path === activeTab?.path,
                                                            )}
                                                            title={entry.path}
                                                            onClick={() => handleEntryClick(entry)}
                                                        >
                                                            {entry.isFolder ? (
                                                                <FolderIcon
                                                                    className={
                                                                        "ave-icon ave-icon__size--small"
                                                                    }
                                                                />
                                                            ) : (
                                                                <FileIcon
                                                                    className={
                                                                        "ave-icon ave-icon__size--small"
                                                                    }
                                                                />
                                                            )}
                                                            <span
                                                                className={"ave-breadcrumb__entry-name"}
                                                            >
                                                            {entry.name}
                                                        </span>
                                                        </div>
                                                    ),
                                                )}
                                            </AveScrollContainer>
                                        </div>
                                    </AvePopover.Trigger>
                                </AvePopover>
                            )}
                        </Fragment>
                    );
                })}
            </AveScrollContainer>
        </div>
    );
}

export default AveBreadcrumb;
