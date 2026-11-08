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
    onToggle: (node: FileEntry) => void;
    /** Opens a file entry as a tab; folders toggle instead of opening. */
    onOpen: (node: FileEntry) => void;
};

/**
 * One row of the virtualized tree.
 *
 * Memoized because the virtualizer re-renders the list whenever the visible
 * range changes: a row whose entry, depth, expansion state and toggle callback
 * are unchanged must not re-render just because the range moved.
 */
const AveTreeNode = memo(function AveTreeNode({
    node,
    depth,
    isExpanded,
    onToggle,
    onOpen,
}: AveTreeNodeProps) {
    // These three icons are the hottest icons in the app, so they are imported
    // eagerly instead of going through AveIcon's lazy/Suspense path. A fast
    // scroll mounts many rows per frame; skipping the lazy wrapper per row
    // keeps that mount cheap.
    const Icon = node.isFolder ? (isExpanded ? FolderOpenIcon : FolderCloseIcon) : FileIcon;

    return (
        <div className={"node-container"} title={node.path}>
            <div
                className={`explorer-${node.isFolder ? "folder" : "file"}`}
                style={{
                    paddingLeft: `calc(var(--padding-2) + ${depth} * var(--padding-3))`,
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
