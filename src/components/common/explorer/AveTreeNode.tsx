import { useState } from "react";
import { FileEntry } from "@/types/explorer/fs";
import "./ave-tree-node.scss";
import AveText from "@/components/ui/text/AveText";
import { fsApi } from "@/api/fs";
import { log } from "@/log/log.ts";
import AveIcon from "@/components/ui/icon/AveIcon";

type AveTreeNodeProps = {
    node: FileEntry;
};

function AveTreeNode({ node }: AveTreeNodeProps) {
    const [isExpanded, setIsExpanded] = useState(false);
    const [children, setChildren] = useState<FileEntry[] | null>(null);
    const [isLoading, setIsLoading] = useState(false);

    async function getFileList() {
        return await fsApi.list(node.path);
    }

    async function toggleFolder() {
        if (!node.isFolder || isLoading) return;

        if (isExpanded) {
            setIsExpanded(false);
            return;
        }

        // Load children on first expansion, then reuse them for later toggles.
        if (children === null) {
            setIsLoading(true);
            try {
                setChildren(await getFileList());
            } catch (error) {
                log.error(`Failed to read folder: ${node.path}`, error);
                return;
            } finally {
                setIsLoading(false);
            }
        }

        setIsExpanded(true);
    }

    return (
        <div className={"node-container"}>
            <div
                className={`explorer-${node.isFolder ? "folder" : "file"}`}
                onClick={node.isFolder ? toggleFolder : undefined}
            >
                <AveIcon
                    name={node.isFolder ? (isExpanded ? "folder-open" : "folder-close") : "file"}
                    size={"small"}
                />
                <AveText tKey={node.name} noTranslate={true} canSelect={false} />
            </div>
            {node.isFolder && isExpanded && children !== null && (
                <div className={"node-children"}>
                    {children.map((child) => (
                        <AveTreeNode key={child.path} node={child} />
                    ))}
                </div>
            )}
        </div>
    );
}

export default AveTreeNode;
