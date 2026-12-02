import { useTranslation } from "react-i18next";
import AveContextMenuItem from "@ui/context-menu/AveContextMenuItem.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
import { clipboardApi } from "@/api/clipboard.ts";
import { useFileClipboardStore } from "@/stores/fileClipboard.ts";
import { notification } from "@/stores/notification.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { log } from "@/log/log.ts";
import { closeAllDocuments, closeDocument, closeDocuments } from "@features/editor/session.ts";

type AveFileTabMenuProps = {
    /** Absolute path of the tab the right-click landed on; every action is relative to it. */
    tabId: string;

    /** Dismisses the menu; called before a close starts so it cannot linger over the result. */
    close: () => void;
};

/**
 * Context menu of one file tab.
 *
 * The right-clicked tab is the pivot of every action: "others" excludes that
 * tab, and "left" / "right" name the single tab drawn directly before and after
 * it in the tab store's order. A background tab can therefore be closed without
 * activating it first, and "close" means the tab the menu was opened for.
 *
 * Tabs are closed through {@link closeDocument} rather than the tab store
 * directly, so a dirty buffer is saved first and a failed save keeps its tab
 * open. "Close others" collects its paths before closing starts: every close
 * removes a tab, and a live range would shift underneath it.
 *
 * "Copy path" writes the system clipboard, so it also drops a pending cut from
 * the explorer's store: that store colours rows that are about to be moved, and
 * writing text makes the cut stale.
 */
function AveFileTabMenu({ tabId, close }: AveFileTabMenuProps) {
    const { t } = useTranslation();
    const tabs = useFileTabStore((state) => state.tabs);
    const clearCut = useFileClipboardStore((state) => state.clearCut);
    const index = tabs.findIndex((tab) => tab.id === tabId);

    // The tab can be gone if its file was deleted while the menu was open.
    if (index === -1) return null;

    const others = [...tabs.slice(0, index), ...tabs.slice(index + 1)].map((tab) => tab.path);
    const previous = tabs[index - 1]?.path;
    const next = tabs[index + 1]?.path;

    const copyPath = async () => {
        close();

        try {
            await clipboardApi.writeText(tabId);
            // The clipboard now holds text, so a previous cut is no longer
            // pending a move and its explorer marks must go.
            clearCut();
        } catch (error) {
            log.error("Failed to copy the path of", tabId, error);
            notification.error(t("ave.notification.clipboard.copy-path-failed"));
        }
    };

    return (
        <div className={"ave-context-menu__file-tab"}>
            <AveContextMenuItem
                text={<AveText tKey={"ave.context-menu.file-tab.close"} />}
                onClick={() => {
                    close();
                    void closeDocument(tabId);
                }}
            />
            <AveContextMenuItem
                text={<AveText tKey={"ave.context-menu.file-tab.close-others"} />}
                disabled={others.length === 0}
                onClick={() => {
                    close();
                    void closeDocuments(others);
                }}
            />
            <AveContextMenuItem
                text={<AveText tKey={"ave.context-menu.file-tab.close-all"} />}
                onClick={() => {
                    close();
                    void closeAllDocuments();
                }}
            />
            <AveDivider />
            <AveContextMenuItem
                text={<AveText tKey={"ave.context-menu.file-tab.close-left"} />}
                disabled={previous === void 0}
                onClick={() => {
                    close();
                    if (previous !== void 0) void closeDocument(previous);
                }}
            />
            <AveContextMenuItem
                text={<AveText tKey={"ave.context-menu.file-tab.close-right"} />}
                disabled={next === void 0}
                onClick={() => {
                    close();
                    if (next !== void 0) void closeDocument(next);
                }}
            />
            <AveDivider />
            <AveContextMenuItem
                icon={<AveIcon name={"copy"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.file.copy-path"} />}
                onClick={() => {
                    void copyPath();
                }}
            />
        </div>
    );
}

export default AveFileTabMenu;
