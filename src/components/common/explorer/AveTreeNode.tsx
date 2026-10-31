import { memo } from "react";
import { FileEntry } from "@/types/explorer/fs";
import "./ave-tree-node.scss";
import AveText from "@/components/ui/text/AveText";
import AveIcon from "@/components/ui/icon/AveIcon";

type AveTreeNodeProps = {
    node: FileEntry;
    /** Nesting level, used to indent the row. */
    depth: number;
    /** Whether this folder's children are currently part of the visible rows. */
    isExpanded: boolean;
    onToggle: (node: FileEntry) => void;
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
}: AveTreeNodeProps) {
    return (
        <div className={"node-container"} title={node.path}>
            <div
                className={`explorer-${node.isFolder ? "folder" : "file"}`}
                style={{
                    paddingLeft: `calc(var(--padding-2) + ${depth} * var(--padding-3))`,
                }}
                onClick={node.isFolder ? () => onToggle(node) : undefined}
            >
                <AveIcon
                    name={node.isFolder ? (isExpanded ? "folder-open" : "folder-close") : "file"}
                    size={"small"}
                />
                <AveText tKey={node.name} noTranslate={true} canSelect={false} />
            </div>
        </div>
    );
});

export default AveTreeNode;
