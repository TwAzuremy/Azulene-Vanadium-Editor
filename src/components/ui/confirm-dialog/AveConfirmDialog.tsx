import "./ave-confirm-dialog.scss";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";

/**
 * Which button the dialog emphasizes, by switching its `variant` to `primary`.
 *
 * - `"cancel"` — the safe choice (default for destructive prompts)
 * - `"confirm"` — the affirmative choice
 * - `"both"` — both buttons highlighted
 * - `"none"` — both stay `transparent`
 */
export type AveConfirmDialogHighlight = "cancel" | "confirm" | "both" | "none";

/**
 * Which button is marked dangerous with `data-danger="true"` (the stylesheet
 * paints it with the error palette). `"none"` marks neither.
 */
export type AveConfirmDialogDanger = "cancel" | "confirm" | "none";

/**
 * Content of {@link AveConfirmDialog}. `title` and `content` are already
 * translated strings — the component only renders them, so the caller decides
 * which language pack (and which interpolation values) apply.
 */
export type AveConfirmDialogOptions = {
    /** Heading shown at the top of the card. */
    title: string;

    /** Body text; mention the affected entry there when the dialog is destructive. */
    content: string;

    /** @default "cancel" */
    highlight?: AveConfirmDialogHighlight;

    /** @default "confirm" */
    danger?: AveConfirmDialogDanger;

    /**
     * Icon shown above the title, replacing the default `info-line` glyph.
     * Rendered inside the card's icon slot, which sizes a single `.ave-icon` to
     * 96px and paints it with the brand palette, so pass one icon element
     * (`<AveIcon name={"warning-line"} />`) rather than a decorated block with
     * its own padding, size or colour.
     *
     * @default <AveIcon name="info-line" />
     */
    icon?: ReactNode;

    /**
     * Whether the dialog can be dismissed without choosing a button (the X in
     * the corner). When `false`, `confirmDialog()` also disables Escape and the
     * mask click, so only the two buttons remain.
     *
     * @default true
     */
    closable?: boolean;

    /**
     * Label of the cancel button; defaults to the translated
     * `ave.confirm-dialog.cancel`.
     */
    cancelText?: string;

    /**
     * Label of the confirm button; defaults to the translated
     * `ave.confirm-dialog.confirm`.
     */
    confirmText?: string;
};

/**
 * Props of {@link AveConfirmDialog}: the content plus the result callback.
 *
 * The callback receives `true` for the confirm button and `false` for every
 * other way out (cancel, X, Escape, mask click). Rendering through
 * `dialog.showModal` and resolving its promise is what `confirmDialog()` does.
 */
export type AveConfirmDialogProps = AveConfirmDialogOptions & {
    onResult: (confirmed: boolean) => void;
};

/**
 * Confirmation card rendered inside {@link AveDialog}.
 *
 * The dialog shell owns the mask and the Escape handling; this component only
 * reports which button was pressed, so it stays usable in any container.
 */
function AveConfirmDialog({
    title,
    content,
    highlight = "cancel",
    danger = "confirm",
    icon,
    closable = true,
    cancelText,
    confirmText,
    onResult,
}: AveConfirmDialogProps) {
    const { t } = useTranslation();
    const titleId = useId();
    const contentId = useId();
    const cancelRef = useRef<HTMLButtonElement>(null);

    // Move focus into the dialog so a keyboard user is not stranded outside it
    // when Escape, the mask and the X are all disabled. Cancel is focused on
    // purpose: it is the safe answer, and Space/Enter must not delete by reflex.
    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    const cancelHighlighted = highlight === "cancel" || highlight === "both";
    const confirmHighlighted = highlight === "confirm" || highlight === "both";

    return (
        <div
            className={"ave-confirm-dialog"}
            role={"alertdialog"}
            aria-modal={"true"}
            aria-labelledby={titleId}
            aria-describedby={contentId}
        >
            {closable ? (
                <header className={"ave-confirm-dialog__header"}>
                    <AveButton
                        className={"ave-confirm-dialog__close"}
                        aria-label={t("ave.confirm-dialog.close")}
                        icon={<AveIcon name={"close"} size={"small"} />}
                        onClick={() => {
                            onResult(false);
                        }}
                    />
                </header>
            ) : null}
            <div className={"ave-confirm-dialog__icon"}>
                {icon ?? <AveIcon name={"info-line"} />}
            </div>
            <div className={"ave-confirm-dialog__title"}>
                <h4 className={"ave-confirm-dialog__title--text"} id={titleId}>
                    {title}
                </h4>
            </div>

            <p className={"ave-confirm-dialog__content"} id={contentId}>
                {content}
            </p>

            <div className={"ave-confirm-dialog__operation"}>
                <AveButton
                    ref={cancelRef}
                    className={"ave-confirm-dialog__operation--cancel"}
                    variant={cancelHighlighted ? "primary" : "transparent"}
                    data-danger={danger === "cancel" ? "true" : void 0}
                    text={
                        <AveText
                            tKey={cancelText ?? t("ave.confirm-dialog.cancel")}
                            noTranslate={true}
                        />
                    }
                    onClick={() => {
                        onResult(false);
                    }}
                />
                <AveButton
                    className={"ave-confirm-dialog__operation--confirm"}
                    variant={confirmHighlighted ? "primary" : "transparent"}
                    data-danger={danger === "confirm" ? "true" : void 0}
                    text={
                        <AveText
                            tKey={confirmText ?? t("ave.confirm-dialog.confirm")}
                            noTranslate={true}
                        />
                    }
                    onClick={() => {
                        onResult(true);
                    }}
                />
            </div>
        </div>
    );
}

export default AveConfirmDialog;
