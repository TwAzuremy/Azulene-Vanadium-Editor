import { useState, AnimationEvent } from "react";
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
    // Whether to render the DOM: true when expanded; 
    // stay true during the collapse animation; 
    // set to false after the animation ends
    const [isMounted, setIsMounted] = useState(false);
    const [children, setChildren] = useState<FileEntry[] | null>(null);
    const [isLoading, setIsLoading] = useState(false);

    async function getFileList() {
        return await fsApi.list(node.path);
    }

    async function toggleFolder() {
        if (!node.isFolder || isLoading) return;

        if (isExpanded) {
            // First just change isExpanded, 
            // so that data-expanded becomes false to trigger the closing animation
            // The real uninstall happens on `onAnimationEnd`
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

        // Mounting and expanding take effect in the same render; 
        // data-expanded is directly true, naturally triggering `folder-open`
        setIsMounted(true);
        setIsExpanded(true);
    }

    function handleAnimationEnd(event: AnimationEvent<HTMLDivElement>) {
        if (event.target !== event.currentTarget) return;

        // After the animation finishes playing, 
        // only then do we actually unload the child nodes.
        if (!isExpanded) {
            setIsMounted(false);
        }
    }

    return (
        <div className={"node-container"} title={node.path}>
            <div
                className={`explorer-${node.isFolder ? "folder" : "file"}`}
                onClick={node.isFolder ? toggleFolder : void 0}
            >
                <AveIcon
                    name={node.isFolder ? (isExpanded ? "folder-open" : "folder-close") : "file"}
                    size={"small"}
                />
                <AveText tKey={node.name} noTranslate={true} canSelect={false} />
            </div>
            {node.isFolder && (
                <div className={"node-animation"}
                    // Don't output data-expanded when not mounted, 
                    // base style 0fr, to avoid accidentally triggering the close animation
                    data-expanded={isMounted ? isExpanded : void 0}
                    onAnimationEnd={handleAnimationEnd}>
                    {isMounted && children !== null && (
                        <div className={"node-children"}>
                            {children.map((child) => (
                                <AveTreeNode key={child.path} node={child} />
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

export default AveTreeNode;
