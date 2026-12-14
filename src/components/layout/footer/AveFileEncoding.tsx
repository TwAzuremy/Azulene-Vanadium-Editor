import "./ave-file-encoding.scss";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import { useDocStore } from "@/stores/doc.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { setDocumentEncoding } from "@features/editor/session.ts";
import { useMovingHighlight } from "@lib/dom/useMovingHighlight.ts";
import type { Encoding } from "@/bindings.ts";

type ListedEncoding = Exclude<Encoding, "other" | "unknown">;

/** Selectable encodings, in menu order. */
const ENCODING_OPTIONS: readonly ListedEncoding[] = [
    "utf8",
    "utf8Bom",
    "utf16Le",
    "utf16Be",
    "utf32Le",
    "utf32Be",
    "ascii",
    "iso88591",
    "windows1252",
    "gb2312",
    "gbk",
    "big5",
    "shiftJis",
    "eucKr",
];

const ENCODING_LABEL_KEYS: Record<ListedEncoding, string> = {
    utf8: "ave.footer.encoding.utf8",
    utf8Bom: "ave.footer.encoding.utf8Bom",
    utf16Le: "ave.footer.encoding.utf16Le",
    utf16Be: "ave.footer.encoding.utf16Be",
    utf32Le: "ave.footer.encoding.utf32Le",
    utf32Be: "ave.footer.encoding.utf32Be",
    ascii: "ave.footer.encoding.ascii",
    iso88591: "ave.footer.encoding.iso88591",
    windows1252: "ave.footer.encoding.windows1252",
    gb2312: "ave.footer.encoding.gb2312",
    gbk: "ave.footer.encoding.gbk",
    big5: "ave.footer.encoding.big5",
    shiftJis: "ave.footer.encoding.shiftJis",
    eucKr: "ave.footer.encoding.eucKr",
};

function isListed(encoding: Encoding): encoding is ListedEncoding {
    return encoding !== "other" && encoding !== "unknown";
}

/**
 * Encoding readout and picker for the footer.
 *
 * The selector returns primitive store fields, not `DocMeta`, so autosave
 * patches do not re-render the footer. Changing the encoding marks the
 * document dirty and schedules the normal autosave path; the in-memory text
 * stays decoded while the next write uses the selected on-disk encoding.
 */
function AveFileEncoding() {
    const { t } = useTranslation();
    const activePath = useFileTabStore((state) => state.activeTabId);
    const encoding = useDocStore((state) => {
        const meta = activePath === null ? undefined : state.docs[activePath];
        return meta !== undefined && meta.phase === "ready" ? meta.encoding : null;
    });
    const encodingLabel = useDocStore((state) => {
        const meta = activePath === null ? undefined : state.docs[activePath];
        return meta !== undefined && meta.phase === "ready" ? meta.encodingLabel : null;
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
    const highlight = useMovingHighlight({ rowSelector: ".ave-file-encoding__option" });
    const hideHighlight = highlight.hide;

    useEffect(() => {
        setOpen(false);
    }, [activePath]);

    // Forget where the band sat when the menu closes, so the next open lands on
    // the first hovered row instead of sliding in from the old one.
    useEffect(() => {
        if (!open) hideHighlight();
    }, [hideHighlight, open]);

    if (encoding === null || activePath === null) return null;

    const listed = isListed(encoding);
    const displayLabel = listed
        ? t(ENCODING_LABEL_KEYS[encoding])
        : encodingLabel !== null && encodingLabel !== ""
          ? encodingLabel
          : t("ave.footer.encoding.other");

    return (
        <>
            <AveDivider direction={"vertical"} />
            <AvePopover
                className={"ave-file-encoding"}
                strategy={"fixed"}
                placement={"top"}
                alignment={"end"}
                open={open}
                onOpenChange={setOpen}
            >
                <AvePopover.Content>
                    <button
                        type={"button"}
                        className={"ave-file-encoding__trigger"}
                        aria-label={t("ave.footer.encoding.label")}
                        aria-haspopup={"menu"}
                        aria-expanded={open}
                        disabled={!editable}
                    >
                        <span className={"ave-file-encoding__label"}>{displayLabel}</span>
                    </button>
                </AvePopover.Content>
                <AvePopover.Trigger>
                    <div className={"ave-file-encoding__menu"} role={"menu"}>
                        <AveScrollContainer
                            className={"ave-file-encoding__scroll"}
                            horizontal={false}
                            fade={true}
                        >
                            <div className={"ave-file-encoding__list"} ref={highlight.surfaceRef}>
                                <div
                                    ref={highlight.highlightRef}
                                    className={"ave-file-encoding__highlight"}
                                    aria-hidden={true}
                                />
                                {!listed && (
                                    <div className={"ave-file-encoding__other"}>
                                        <div
                                            className={"ave-file-encoding__other-label"}
                                            role={"presentation"}
                                        >
                                            {t("ave.footer.encoding.other")}
                                        </div>
                                        <button
                                            type={"button"}
                                            role={"menuitemradio"}
                                            aria-checked={true}
                                            className={"ave-file-encoding__option"}
                                            data-active={"true"}
                                            data-disabled={String(!editable)}
                                            disabled={!editable}
                                            onClick={() => setOpen(false)}
                                        >
                                            {displayLabel}
                                        </button>
                                    </div>
                                )}
                                {ENCODING_OPTIONS.map((option) => (
                                    <button
                                        key={option}
                                        type={"button"}
                                        role={"menuitemradio"}
                                        aria-checked={encoding === option}
                                        className={"ave-file-encoding__option"}
                                        data-active={String(encoding === option)}
                                        data-disabled={String(!editable)}
                                        disabled={!editable}
                                        onClick={() => {
                                            setDocumentEncoding(activePath, option);
                                            setOpen(false);
                                        }}
                                    >
                                        {t(ENCODING_LABEL_KEYS[option])}
                                    </button>
                                ))}
                            </div>
                        </AveScrollContainer>
                    </div>
                </AvePopover.Trigger>
            </AvePopover>
        </>
    );
}

export default AveFileEncoding;
