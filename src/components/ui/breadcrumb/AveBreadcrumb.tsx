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
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import { combinedClassName } from "@lib/dom/className.ts";
import { fsApi } from "@/api/fs.ts";
import { log } from "@/log/log.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import { notification } from "@/stores/notification.ts";
import { useTranslation } from "react-i18next";
import type { FileEntry } from "@/types/explorer/fs.ts";
import AveBreadcrumbItem from "./AveBreadcrumbItem.tsx";
import { buildBreadcrumbItems, pathName, type BreadcrumbSegment } from "./breadcrumbPath.ts";

/**
 * `AveBreadcrumb` renders the path of the active file, from the workspace root
 * down to the file name.
 *
 * Clicking a folder segment opens a panel with that folder's children, loaded
 * before the panel becomes visible so its transition runs against the final
 * content. Picking a folder from the panel keeps it open on that folder; picking
 * a file opens it in a tab and returns the breadcrumb to the active file.
 *
 * This component owns the state: which folder is being browsed, which panel is
 * open, and which listing the panel shows. `AveBreadcrumbItem` renders one
 * segment from those values, and `breadcrumbPath.ts` decides what the path
 * itself looks like.
 *
 * Native `<div>` attributes are forwarded to the root element; `className` is
 * **merged** with `ave-breadcrumb`.
 */
export type AveBreadcrumbProps = React.HTMLAttributes<HTMLDivElement>;

function AveBreadcrumb({ className, ...props }: AveBreadcrumbProps) {
    const { t } = useTranslation();
    const workspace = useWorkspaceStore((state) => state.workspace);
    const activeTab = useFileTabStore(
        (state) => state.tabs.find((tab) => tab.id === state.activeTabId) ?? null,
    );
    const openFileTab = useFileTabStore((state) => state.openFileTab);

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
    const openFolder = useCallback(
        (path: string) => {
            const loadId = loadIdRef.current + 1;
            loadIdRef.current = loadId;

            setMenuOpen(false);
            setMenuPath(path);
            setEntries([]);

            void (async () => {
                try {
                    log.debug("Listing the breadcrumb folder:", path);
                    const listing = await fsApi.list(path);
                    if (loadIdRef.current !== loadId) return;

                    log.debug("Breadcrumb folder listed:", path, "| entries:", listing.length);
                    setEntries(listing);
                    setMenuOpen(listing.length > 0);
                } catch (error) {
                    if (loadIdRef.current !== loadId) return;
                    log.error(`Failed to read the breadcrumb folder: ${path}`, error);
                    notification.error(t("ave.notification.folder.read-failed"));
                }
            })();
        },
        [t],
    );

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
        (segment: BreadcrumbSegment) => {
            if (menuOpen && menuPath === segment.path) {
                setMenuOpen(false);
                return;
            }

            openFolder(segment.path);
        },
        [menuOpen, menuPath, openFolder],
    );

    const handleEntryClick = useCallback(
        (entry: FileEntry) => {
            setMenuOpen(false);

            if (entry.isFolder) {
                log.debug("Browsing into the breadcrumb folder:", entry.path);
                setBrowsedPath(entry.path);
                return;
            }

            setBrowsedPath(null);
            openFileTab(entry.path, entry.name);
        },
        [openFileTab],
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

                    return (
                        <Fragment key={item.path}>
                            {index > 0 ? (
                                <AveIcon aria-hidden={true} name={"right"} size={"small"} />
                            ) : null}
                            <AveBreadcrumbItem
                                segment={item}
                                isLast={isLast}
                                isFile={isFileItem && isLast}
                                open={menuOpen && menuPath === item.path}
                                entries={menuPath === item.path ? entries : []}
                                activePath={activeTab?.path ?? null}
                                onOpenChange={(next) => handlePopoverOpenChange(item.path, next)}
                                onSelect={() => handleSegmentClick(item)}
                                onEntrySelect={handleEntryClick}
                            />
                        </Fragment>
                    );
                })}
            </AveScrollContainer>
        </div>
    );
}

export default AveBreadcrumb;
