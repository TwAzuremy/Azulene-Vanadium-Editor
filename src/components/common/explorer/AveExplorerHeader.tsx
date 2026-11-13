import { useTranslation } from "react-i18next";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveWorkspaceHistory from "./AveWorkspaceHistory.tsx";
import type { Workspace, WorkspaceHistoryEntry } from "@/types/explorer/workspace.ts";

type AveExplorerHeaderProps = {
    /** The open workspace, or `null` when the explorer starts empty. */
    workspace: Workspace | null;

    /** Recently opened workspaces, newest first. */
    history: WorkspaceHistoryEntry[];

    /** Picks and loads a workspace (the label acts as the picker button). */
    onOpenWorkspace: () => void;

    /** Reveals the open workspace in the system file manager. */
    onOpenInSystemDisk: () => void;

    /** Re-opens the workspace remembered at `path`. */
    onOpenHistoryEntry: (path: string) => void;

    /** Empties the history list. */
    onClearHistory: () => void;
};

/**
 * Top bar of the explorer: the workspace picker, the reveal-in-system button and
 * the history popover.
 *
 * It renders no state of its own — everything is driven by the explorer, which
 * owns the workspace and the history.
 */
function AveExplorerHeader({
    workspace,
    history,
    onOpenWorkspace,
    onOpenInSystemDisk,
    onOpenHistoryEntry,
    onClearHistory,
}: AveExplorerHeaderProps) {
    const { t } = useTranslation();

    return (
        <header className={"ave-explorer__header"}>
            <div className={"ave-explorer__workspace"} onClick={onOpenWorkspace}>
                <AveIcon name={"workspace"} size={"small"} />
                <span className={"ave-explorer__workspace--name"}>
                    {workspace?.name ?? t("ave.explorer.header.select-workspace")}
                </span>
            </div>
            <AveTooltip
                tip={<AveText tKey={"ave.explorer.header.open-on-disk"} />}
                placement={"bottom"}
            >
                <AveButton
                    icon={<AveIcon name={"hard-drive"} size={"small"} />}
                    size={"small"}
                    disabled={!workspace}
                    onClick={onOpenInSystemDisk}
                />
            </AveTooltip>
            <AveDivider direction={"vertical"} />
            <AveWorkspaceHistory
                history={history}
                onOpen={onOpenHistoryEntry}
                onClear={onClearHistory}
            />
        </header>
    );
}

export default AveExplorerHeader;
