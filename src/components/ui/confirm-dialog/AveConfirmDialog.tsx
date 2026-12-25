import "./ave-confirm-dialog.scss";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useEntered } from "@lib/dom/motion.ts";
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
    /**
     * Plays the exit before the caller unmounts the card. Callers that keep the
     * element mounted for one transition (the overlay hook does) flip this to
     * `true` instead of dropping it, so the card fades and shrinks instead of
     * vanishing in a single frame.
     *
     * @default false
     */
    closing?: boolean;

    /**
     * Render the card in its own overlay instead of on the global dialog host
     * ({@link AveDialog}).
     *
     * The overlay is portalled to `document.body` and positioned `absolute;
     * inset: 0`, so it dims the whole window rather than being clipped to the
     * page that rendered it — the settings page is itself a dialog card with
     * `overflow: hidden` and a `transform`, which would otherwise become the
     * containing block. Not being routed through the dialog store is what makes
     * it usable from inside another dialog: `confirmDialog()` would hand its
     * card to the single-instance store and replace the dialog that is already
     * open (the settings page) instead of stacking over it.
     *
     * In this mode Escape, the mask click and the focus hand-off are handled
     * here; body scroll locking stays with the dialog underneath.
     *
     * @default false
     */
    overlay?: boolean;

    onResult: (confirmed: boolean) => void;

    /**
     * Called instead of {@link onResult} when the dialog is dismissed without
     * choosing a button (the X, Escape, or the mask in overlay mode). Lets a
     * caller tell "close" apart from the cancel button.
     */
    onDismiss?: () => void;
};

/**
 * Confirmation card, usable in two hosting modes:
 *
 * - Default — the bare card. The caller's dialog host supplies the mask, the
 *   blur and the Escape handling; this is how `confirmDialog()` renders it.
 * - {@link AveConfirmDialogProps.overlay} — the card brings its own absolutely
 *   positioned mask, so it can be rendered inside a container that is not the
 *   dialog host and still look like a modal, e.g. a page that is itself a dialog
 *   and must stay visible underneath. `useConfirmDialog()` renders it this way.
 *
 * It only reports which button was pressed, so it stays usable in any container.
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
    overlay = false,
    closing = false,
    onResult,
    onDismiss,
}: AveConfirmDialogProps) {
    const { t } = useTranslation();
    const titleId = useId();
    const contentId = useId();
    const cancelRef = useRef<HTMLButtonElement>(null);

    // Entrance is a transition, not an animation: the card mounts in its hidden
    // state and flips `data-entered` once the first paint has landed, so the
    // browser has a start value to interpolate from.
    const entered = useEntered();

    // Move focus into the dialog so a keyboard user is not stranded outside it
    // when Escape, the mask and the X are all disabled. Cancel is focused on
    // purpose: it is the safe answer, and Space/Enter must not delete by reflex.
    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    // Escape is owned by this card in overlay mode. The listener runs in the
    // capture phase on purpose: the dialog host underneath also listens for
    // Escape on `window` (bubble phase) and would otherwise close the page the
    // confirmation was opened from. Capture reaches the event first, so stopping
    // it there keeps the confirm — and the page under it — untouched.
    useEffect(() => {
        if (!overlay) return;

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;

            event.stopPropagation();
            if (!closable) return;
            if (onDismiss) onDismiss();
            else onResult(false);
        };

        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [closable, onDismiss, onResult, overlay]);

    const cancelHighlighted = highlight === "cancel" || highlight === "both";
    const confirmHighlighted = highlight === "confirm" || highlight === "both";

    const card = (
        <div
            className={"ave-confirm-dialog"}
            role={"alertdialog"}
            aria-modal={"true"}
            aria-labelledby={titleId}
            aria-describedby={contentId}
            data-entered={entered}
            data-closing={closing || void 0}
        >
            {closable ? (
                <header className={"ave-confirm-dialog__header"}>
                    <AveButton
                        className={"ave-confirm-dialog__close"}
                        aria-label={t("ave.confirm-dialog.close")}
                        icon={<AveIcon name={"close"} size={"small"} />}
                        onClick={() => {
                            if (onDismiss) onDismiss();
                            else onResult(false);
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

    if (!overlay) return card;

    // Portalled to `document.body` so the layer is laid out against the window,
    // not against whatever ancestor rendered it: a page that is itself a dialog
    // (the settings page) has `position`/`transform` on it, which would otherwise
    // make `inset: 0` stop at that page's box instead of covering the window.
    return createPortal(
        <div
            className={"ave-confirm-dialog__overlay"}
            data-closing={closing || void 0}
            onClick={(event) => {
                // Same rule as the dialog host: only a click on the layer itself
                // hit the mask, not one bubbling out of the card.
                if (!closable) return;
                if (event.target !== event.currentTarget) return;
                if (onDismiss) onDismiss();
                else onResult(false);
            }}
        >
            {card}
        </div>,
        document.body,
    );
}

export default AveConfirmDialog;
