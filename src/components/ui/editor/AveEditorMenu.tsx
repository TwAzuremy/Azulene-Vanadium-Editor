import { useTranslation } from "react-i18next";
import AveContextMenuItem from "@ui/context-menu/AveContextMenuItem.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
import { clipboardApi } from "@/api/clipboard.ts";
import { useFileClipboardStore } from "@/stores/fileClipboard.ts";
import { notification } from "@/stores/notification.ts";
import { log } from "@/log/log.ts";
import type { AveEditorHandle } from "./editorImplementation.ts";

type AveEditorMenuProps = {
    /** Handle of the mounted editor; every action goes through it, never through CodeMirror. */
    handle: AveEditorHandle;

    /** Dismisses the menu; called before an action starts so it cannot linger over the result. */
    close: () => void;
};

/**
 * Context menu of the editor pane: cut, copy and paste.
 *
 * The menu is deliberately written against {@link AveEditorHandle} only, so a
 * future editor library gets it by implementing the same three primitives
 * (`getSelectionText`, `replaceSelection`, `isEditable`) instead of adding a
 * second menu. Copy and cut are disabled without a selection; cut and paste are
 * disabled for read-only documents, while copy still works there because the
 * text can be read but not changed.
 *
 * Cut writes the clipboard first and only deletes the selection afterwards, so
 * a failed write leaves the document untouched.
 */
function AveEditorMenu({ handle, close }: AveEditorMenuProps) {
    const { t } = useTranslation();
    const clearCut = useFileClipboardStore((state) => state.clearCut);
    const selection = handle.getSelectionText();
    const editable = handle.isEditable();

    /**
     * Dismisses the menu, runs one clipboard action, then returns focus to the
     * editor. Failures only notify: the document still holds its text, so there
     * is nothing to undo.
     */
    const run = (task: () => Promise<void>, failureKey: string, message: string) => {
        close();

        void (async () => {
            try {
                await task();
            } catch (error) {
                log.error(message, error);
                notification.error(t(failureKey));
            }

            // The clicked item is gone with the menu, so typing must land in
            // the editor again without an extra click.
            handle.focus();
        })();
    };

    /** Writes text, which makes a pending explorer cut stale, as "Copy Path" does. */
    const write = async (text: string) => {
        await clipboardApi.writeText(text);
        clearCut();
    };

    const copy = () =>
        run(
            async () => {
                const text = handle.getSelectionText();
                if (text === "") return;
                await write(text);
            },
            "ave.notification.clipboard.write-failed",
            "Failed to copy the editor selection",
        );

    const cut = () =>
        run(
            async () => {
                const text = handle.getSelectionText();
                if (text === "") return;
                await write(text);
                handle.replaceSelection("");
            },
            "ave.notification.clipboard.write-failed",
            "Failed to cut the editor selection",
        );

    const paste = () =>
        run(
            async () => {
                const text = await clipboardApi.readText();
                // Files or an image on the clipboard carry no text to insert.
                if (text !== "") handle.replaceSelection(text);
            },
            "ave.notification.paste.failed",
            "Failed to paste into the editor",
        );

    return (
        <div className={"ave-context-menu__editor"}>
            <AveContextMenuItem
                icon={<AveIcon name={"cut"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.editor.cut"} />}
                disabled={!editable || selection === ""}
                onClick={() => {
                    cut();
                }}
            />
            <AveContextMenuItem
                icon={<AveIcon name={"copy"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.editor.copy"} />}
                disabled={selection === ""}
                onClick={() => {
                    copy();
                }}
            />
            <AveContextMenuItem
                icon={<AveIcon name={"paste"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.editor.paste"} />}
                disabled={!editable}
                onClick={() => {
                    paste();
                }}
            />
        </div>
    );
}

export default AveEditorMenu;
