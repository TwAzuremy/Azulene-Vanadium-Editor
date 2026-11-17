import AveDivider from "@ui/divider/AveDivider.tsx";
import { useDocStore } from "@/stores/doc.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import type { DocMeta } from "@type/editor/doc.ts";

/** Display names for the encodings `stat_file` can report. */
const ENCODING_LABELS: Record<DocMeta["encoding"], string> = {
    utf8: "UTF-8",
    utf8Bom: "UTF-8 BOM",
    utf16Le: "UTF-16 LE",
    utf16Be: "UTF-16 BE",
    unknown: "—",
};

/**
 * Encoding readout for the footer.
 *
 * The selector returns the encoding string, not the `DocMeta` object, so
 * autosave patches (`saveState`, `savedVersion`, …) do not re-render it. Split
 * from `AveFooter` so the surrounding layout never re-renders for editor data.
 */
function AveFileEncoding() {
    const activeTabId = useFileTabStore((state) => state.activeTabId);
    const encoding = useDocStore((state) => {
        const meta = activeTabId === null ? undefined : state.docs[activeTabId];
        return meta !== undefined && meta.phase === "ready" ? meta.encoding : null;
    });

    if (encoding === null) return null;

    return (
        <>
            <AveDivider direction={"vertical"} />
            <span className={"file-encoding"}>{ENCODING_LABELS[encoding]}</span>
        </>
    );
}

export default AveFileEncoding;
