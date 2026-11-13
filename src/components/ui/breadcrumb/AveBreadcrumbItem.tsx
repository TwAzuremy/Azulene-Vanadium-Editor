import React from "react";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import FileIcon from "@icons/file.svg?react";
import FolderIcon from "@icons/folder-close.svg?react";
import type { FileEntry } from "@/types/explorer/fs.ts";
import { isSamePath } from "@features/explorer/pathUtils.ts";
import type { BreadcrumbSegment } from "./breadcrumbPath.ts";

/** One child of the listed folder: its glyph, name and active state. */
type BreadcrumbEntryProps = {
    entry: FileEntry;

    /** The entry is the file open in the active tab, so it is highlighted. */
    active: boolean;

    onSelect: () => void;
};

/**
 * A row of the folder panel. The glyph comes from the icon set rather than
 * `AveIcon` because these are React components imported from `.svg` files, and
 * the row reuses `ave-icon` + `ave-icon__size--small` for sizing.
 */
function BreadcrumbEntry({ entry, active, onSelect }: BreadcrumbEntryProps) {
    const Glyph = entry.isFolder ? FolderIcon : FileIcon;

    return (
        <div
            className={"ave-breadcrumb__entry"}
            data-kind={entry.isFolder ? "folder" : "file"}
            data-active={String(active)}
            title={entry.path}
            onClick={onSelect}
        >
            <Glyph className={"ave-icon ave-icon__size--small"} />
            <span className={"ave-breadcrumb__entry-name"}>{entry.name}</span>
        </div>
    );
}

/**
 * `AveBreadcrumbItem` renders one segment of the path.
 *
 * A folder segment is a button that opens a panel listing the folder's
 * children; the panel is controlled by the breadcrumb, which loads the children
 * before it opens and keeps at most one panel on screen. The last segment of a
 * file path is plain text, because a file has nothing to list.
 *
 * This component is presentational: it owns no state and no listing, so the
 * breadcrumb alone decides what is open and what the panel contains.
 */
export type AveBreadcrumbItemProps = {
    /** Folder or file this segment stands for. */
    segment: BreadcrumbSegment;

    /** Last segment of the path; marked as the current page. */
    isLast: boolean;

    /**
     * The last segment is a file. It renders as inert text instead of a button:
     * there is nothing for a click on a file name to open.
     */
    isFile?: boolean;

    /** The panel of this segment is the one on screen. */
    open: boolean;

    /**
     * Children of the folder, already loaded. The breadcrumb passes an empty
     * list for the segments whose panel is closed, so a stale listing can never
     * leak into another folder's panel.
     */
    entries: FileEntry[];

    /** Path of the file in the active tab, highlighted inside the panel. */
    activePath: string | null;

    /** Asks the breadcrumb to apply the requested open state. */
    onOpenChange: (open: boolean) => void;

    /** The segment itself was clicked. */
    onSelect: () => void;

    /** An entry of the panel was picked. */
    onEntrySelect: (entry: FileEntry) => void;
};

function AveBreadcrumbItem({
    segment,
    isLast,
    isFile = false,
    open,
    entries,
    activePath,
    onOpenChange,
    onSelect,
    onEntrySelect,
}: AveBreadcrumbItemProps) {
    if (isFile) {
        return (
            <span className={"ave-breadcrumb__item"} aria-current={"page"}>
                {segment.name}
            </span>
        );
    }

    return (
        <AvePopover
            strategy={"fixed"}
            placement={"top"}
            alignment={"start"}
            open={open}
            onOpenChange={onOpenChange}
        >
            <AvePopover.Content>
                <button
                    type={"button"}
                    className={"ave-breadcrumb__item"}
                    aria-current={isLast ? "page" : undefined}
                    aria-expanded={open}
                    onClick={onSelect}
                >
                    {segment.name}
                </button>
            </AvePopover.Content>
            <AvePopover.Trigger>
                <div className={"ave-breadcrumb__fixed--container"}>
                    <AveScrollContainer
                        className={"ave-breadcrumb__list"}
                        horizontal={false}
                        fade={true}
                        style={
                            {
                                "--ave-breadcrumb-list-rows": entries.length,
                            } as React.CSSProperties
                        }
                    >
                        {entries.map((entry) => (
                            <BreadcrumbEntry
                                key={entry.path}
                                entry={entry}
                                active={
                                    !entry.isFolder &&
                                    activePath !== null &&
                                    isSamePath(entry.path, activePath)
                                }
                                onSelect={() => onEntrySelect(entry)}
                            />
                        ))}
                    </AveScrollContainer>
                </div>
            </AvePopover.Trigger>
        </AvePopover>
    );
}

export default AveBreadcrumbItem;
