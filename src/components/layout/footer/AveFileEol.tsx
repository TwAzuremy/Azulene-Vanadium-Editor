import "./ave-file-eol.scss";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AvePopover from "@ui/popover/AvePopover.tsx";
import { useDocStore } from "@/stores/doc.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { setDocumentEol } from "@features/editor/session.ts";
import { useMovingHighlight } from "@lib/dom/useMovingHighlight.ts";
import type { Eol } from "@/bindings.ts";

/** Line endings the footer can switch between, in display order. */
const EOL_OPTIONS: readonly Exclude<Eol, "mixed">[] = ["crlf", "lf", "cr"];

const EOL_LABEL_KEYS: Record<Eol, string> = {
    crlf: "ave.footer.eol.crlf",
    lf: "ave.footer.eol.lf",
    cr: "ave.footer.eol.cr",
    mixed: "ave.footer.eol.mixed",
};

/**
 * Line-ending readout and picker for the footer.
 *
 * The selector returns the EOL string, not the `DocMeta` object, so autosave
 * patches do not re-render it. Changing the option marks the document dirty
 * and schedules the normal autosave path; the editor buffer always stays LF.
 */
function AveFileEol() {
    const { t } = useTranslation();
    const activePath = useFileTabStore((state) => state.activeTabId);
    const eol = useDocStore((state) => {
        const meta = activePath === null ? undefined : state.docs[activePath];
        return meta !== undefined && meta.phase === "ready" ? meta.eol : null;
    });
    const editable = useDocStore((state) => {
        const meta = activePath === null ? undefined : state.docs[activePath];
        return (
            meta !== undefined && meta.phase === "ready" && meta.mode === "editor" && !meta.readOnly
        );
    });

    const [open, setOpen] = useState(false);
    // The option hover is one band that slides between rows instead of every
    // row fading its own background; see `useMovingHighlight`.
    const highlight = useMovingHighlight({ rowSelector: ".ave-file-eol__option" });
    const hideHighlight = highlight.hide;

    useEffect(() => {
        setOpen(false);
    }, [activePath]);

    // Forget where the band sat when the menu closes, so the next open lands on
    // the first hovered row instead of sliding in from the old one.
    useEffect(() => {
        if (!open) hideHighlight();
    }, [hideHighlight, open]);

    if (eol === null || activePath === null) return null;

    return (
        <>
            <AveDivider direction={"vertical"} />
            <AvePopover
                className={"ave-file-eol"}
                strategy={"fixed"}
                placement={"top"}
                alignment={"end"}
                open={open}
                onOpenChange={setOpen}
            >
                <AvePopover.Content>
                    <button
                        type={"button"}
                        className={"ave-file-eol__trigger"}
                        aria-label={t("ave.footer.eol.label")}
                        aria-haspopup={"menu"}
                        aria-expanded={open}
                        disabled={!editable}
                    >
                        <span className={"ave-file-eol__label"}>{t(EOL_LABEL_KEYS[eol])}</span>
                    </button>
                </AvePopover.Content>
                <AvePopover.Trigger>
                    <div className={"ave-file-eol__menu"} role={"menu"} ref={highlight.surfaceRef}>
                        <div
                            ref={highlight.highlightRef}
                            className={"ave-file-eol__highlight"}
                            aria-hidden={true}
                        />
                        {EOL_OPTIONS.map((option) => (
                            <button
                                key={option}
                                type={"button"}
                                role={"menuitemradio"}
                                aria-checked={eol === option}
                                className={"ave-file-eol__option"}
                                data-active={String(eol === option)}
                                data-disabled={String(!editable)}
                                disabled={!editable}
                                onClick={() => {
                                    setDocumentEol(activePath, option);
                                    setOpen(false);
                                }}
                            >
                                {t(EOL_LABEL_KEYS[option])}
                            </button>
                        ))}
                    </div>
                </AvePopover.Trigger>
            </AvePopover>
        </>
    );
}

export default AveFileEol;
