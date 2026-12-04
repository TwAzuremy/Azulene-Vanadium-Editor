import AveConfirmDialog from "./AveConfirmDialog.tsx";
import type { AveConfirmDialogOptions } from "./AveConfirmDialog.tsx";
import { dialog } from "@/stores/dialog.ts";

/**
 * Opens {@link AveConfirmDialog} through the global dialog host and resolves to
 * whether the user confirmed.
 *
 * The host holds a single dialog, so this function **replaces** whatever is open
 * — calling it from inside the settings page would swap that page out for the
 * prompt. Use `useConfirmDialog()` from `./useConfirmDialog.tsx` for a prompt
 * opened from inside another dialog; render its `element` in the page's JSX.
 *
 * The dialog's `closable` flag is applied in both places it matters: the card
 * hides its X, and the host receives `maskClosable` / `escapeClosable` so Escape
 * and a mask click cannot dismiss a destructive prompt either.
 *
 * Any way out that is not the confirm button resolves to `false` — including a
 * dialog superseded by a later `showModal`, whose promise the store settles with
 * `undefined`.
 */
export async function confirmDialog(options: AveConfirmDialogOptions): Promise<boolean> {
    const closable = options.closable ?? true;

    const result = await dialog.showModal<boolean>({
        content: ({ close }) => (
            <AveConfirmDialog
                {...options}
                onResult={(confirmed) => {
                    close(confirmed);
                }}
            />
        ),
        maskClosable: closable,
        escapeClosable: closable,
    });

    return result === true;
}
