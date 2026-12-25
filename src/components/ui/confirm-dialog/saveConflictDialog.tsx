import i18n from "i18next";
import { dialog } from "@/stores/dialog.ts";
import AveConfirmDialog from "./AveConfirmDialog.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";

/** How the user answered a save-conflict prompt. */
export type SaveConflictChoice = "overwrite" | "reload" | "dismiss";

/**
 * Asks how to resolve a save conflict: close the dialog and keep editing,
 * reload the disk contents, or overwrite the modified file.
 *
 * The global dialog host handles Escape and mask clicks; both resolve the
 * store promise with `undefined`, which is treated as dismiss.
 */
export async function saveConflictDialog(): Promise<SaveConflictChoice> {
    const result = await dialog.showModal<SaveConflictChoice>({
        content: ({ close }) => (
            <AveConfirmDialog
                title={i18n.t("ave.save.conflict.title")}
                content={i18n.t("ave.save.conflict.content")}
                icon={<AveIcon name={"warning"} />}
                highlight={"cancel"}
                danger={"confirm"}
                cancelText={i18n.t("ave.save.conflict.reload")}
                confirmText={i18n.t("ave.save.conflict.overwrite")}
                onDismiss={() => close("dismiss")}
                onResult={(confirmed) => close(confirmed ? "overwrite" : "reload")}
            />
        ),
        maskClosable: true,
        escapeClosable: true,
    });

    return result ?? "dismiss";
}
