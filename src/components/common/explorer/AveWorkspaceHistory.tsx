import "./ave-workspace-history.scss";
import AvePopover from "@/components/ui/popover/AvePopover.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import HistoryEmpTyIll from "@illustrations/history-empty.svg?react";
import { useMovingHighlight } from "@lib/dom/useMovingHighlight.ts";
import type { WorkspaceHistoryEntry } from "@/types/explorer/workspace.ts";

type AveWorkspaceHistoryProps = {
    /** Recently opened workspaces, newest first. */
    history: WorkspaceHistoryEntry[];

    /** Opens the workspace remembered at `path`. */
    onOpen: (path: string) => void;

    /** Empties the history. */
    onClear: () => void;
};

/**
 * The history control in the explorer header: a button that opens a popover
 * listing the workspaces remembered across sessions.
 *
 * It owns the button and the popover panel so the header only has to position
 * it; the history itself lives in the explorer (see `useWorkspaceHistory`).
 */
function AveWorkspaceHistory({ history, onOpen, onClear }: AveWorkspaceHistoryProps) {
    // The list moves one hover background between its entries instead of each
    // entry fading its own in and out.
    const highlight = useMovingHighlight({ rowSelector: ".ave-workspace-history__item" });

    return (
        <AvePopover placement={"right"} alignment={"start"}>
            <AvePopover.Content>
                <AveTooltip
                    tip={<AveText tKey={"ave.explorer.history.title"} />}
                    placement={"bottom"}
                >
                    <AveButton icon={<AveIcon name={"history"} size={"small"} />} size={"small"} />
                </AveTooltip>
            </AvePopover.Content>
            <AvePopover.Trigger>
                <div className={"ave-workspace-history"}>
                    <header className={"ave-workspace-history__header"}>
                        <h4 className={"ave-workspace-history__title"}>
                            <AveText tKey={"ave.explorer.history.title"} canSelect={false} />
                        </h4>
                        <AveButton
                            className={"ave-workspace-history__clear"}
                            icon={<AveIcon name={"clear"} size={"small"} />}
                            text={<AveText tKey={"ave.explorer.history.clear"} />}
                            variant={"primary"}
                            size={"small"}
                            onClick={onClear}
                        />
                    </header>
                    <AveDivider />
                    <div className={"ave-workspace-history__list"} ref={highlight.surfaceRef}>
                        {/*
                         * One band for the whole list: entries do not paint
                         * their own hover background, so it can slide between
                         * them.
                         */}
                        <div
                            ref={highlight.highlightRef}
                            className={"ave-workspace-history__highlight"}
                            aria-hidden={true}
                        />
                        {history.length === 0 ? (
                            <div className={"ave-workspace-history__empty"}>
                                <HistoryEmpTyIll className="ave-workspace-history__empty-icon" />
                                <AveText tKey={"ave.explorer.history.empty"} canSelect={false} />
                            </div>
                        ) : (
                            history.map((item) => (
                                <div
                                    key={item.path}
                                    className={"ave-workspace-history__item"}
                                    onClick={() => {
                                        // Switching to the same workspace is
                                        // harmless: it just re-lists the root.
                                        onOpen(item.path);
                                    }}
                                >
                                    <AveIcon name={"folder"} size={"medium"} />
                                    <h4 className={"ave-workspace-history__item-name"}>
                                        {item.name}
                                    </h4>
                                    <p
                                        className={"ave-workspace-history__item-path"}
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
    );
}

export default AveWorkspaceHistory;
