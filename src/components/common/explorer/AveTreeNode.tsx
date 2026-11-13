import { memo } from "react";
import { FileEntry } from "@/types/explorer/fs";
import FileIcon from "@icons/file.svg?react";
import FolderCloseIcon from "@icons/folder-close.svg?react";
import FolderOpenIcon from "@icons/folder-open.svg?react";
import "./ave-tree-node.scss";

type AveTreeNodeProps = {
    node: FileEntry;
    /** Nesting level, used to indent the row. */
    depth: number;
    /** Whether this folder's children are currently part of the visible rows. */
    isExpanded: boolean;

    /**
     * Whether this entry's file is the active tab; rendered as `data-active`.
     *
     * Always `false` for folders: they toggle instead of opening a tab.
     */
    active: boolean;

    /**
     * Whether the entry was cut and is waiting to be pasted.
     *
     * Rendered as `data-cut`, which dims the name; copying leaves it unset, so
     * the two clipboard operations stay visually distinct.
     */
    cut?: boolean;

    onToggle: (node: FileEntry) => void;
    /** Opens a file entry as a tab; folders toggle instead of opening. */
    onOpen: (node: FileEntry) => void;
};

/**
 * One row of the virtualized tree.
 *
 * Memoized because the virtualizer re-renders the list whenever the visible
 * range changes: a row whose entry, depth, expansion state, active state and
 * toggle callback are unchanged must not re-render just because the range
 * moved.
 *
 * The active state is a `data-active` attribute, mirroring `AveTabItem`: it is
 * written for both states, so a bare `[data-active]` selector would still match
 * an inactive row and is never used.
 */
const AveTreeNode = memo(function AveTreeNode({
    node,
    depth,
    isExpanded,
    active,
    cut = false,
    onToggle,
    onOpen,
}: AveTreeNodeProps) {
    // These three icons are the hottest icons in the app, so they are imported
    // eagerly instead of going through AveIcon's lazy/Suspense path. A fast
    // scroll mounts many rows per frame; skipping the lazy wrapper per row
    // keeps that mount cheap.
    const Icon = node.isFolder ? (isExpanded ? FolderOpenIcon : FolderCloseIcon) : FileIcon;

    return (
        <div className={"node-container"} title={node.path} data-cut={cut || undefined}>
            <div
                className={`explorer-${node.isFolder ? "folder" : "file"}`}
                data-active={String(active)}
                style={{
                    paddingLeft: `calc(var(--space-2) + ${depth} * var(--space-3))`,
                }}
                onClick={node.isFolder ? () => onToggle(node) : () => onOpen(node)}
            >
                <Icon className={"ave-icon ave-icon__size--small"} />
                <span className={"node-name"}>{node.name}</span>
            </div>
        </div>
    );
});

export default AveTreeNode;
