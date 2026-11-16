import "./ave-large-viewer.scss";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ioApi } from "@/api/io.ts";
import { log } from "@/log/log.ts";

/** Lines fetched per window; the backend caps the byte size on its own. */
const WINDOW_LINES = 1000;

type LargeFileViewerProps = {
    path: string;
    size: number;
};

/**
 * Read-only viewer for documents too large for CodeMirror (tier D).
 *
 * Only the lines that have been scrolled to are held in memory; the backend
 * serves them from a sparse index, so opening a 200 MiB file costs a stat and
 * one window, not a full read.
 */
function LargeFileViewer({ path, size }: LargeFileViewerProps) {
    const { t } = useTranslation();
    const [lines, setLines] = useState<string[]>([]);
    const [total, setTotal] = useState(0);
    const [firstLine, setFirstLine] = useState(0);
    const [atEof, setAtEof] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const loadingRef = useRef(false);
    const containerRef = useRef<HTMLDivElement>(null);

    /**
     * Focus the viewer itself after opening or switching to this tab, so
     * keyboard paging and scrolling work immediately without another click.
     */
    useEffect(() => {
        containerRef.current?.focus({ preventScroll: true });
    }, [path]);

    const load = useCallback(
        async (offset: number) => {
            if (loadingRef.current) return;
            loadingRef.current = true;
            setLoading(true);

            try {
                const window = await ioApi.lineWindow(path, offset, WINDOW_LINES);

                setLines((previous) =>
                    offset === 0 ? window.lines : [...previous, ...window.lines],
                );
                setFirstLine(offset + window.lines.length);
                setTotal(window.totalLines);
                setAtEof(window.atEof);
                setError(null);
            } catch (caught) {
                log.error("Failed to read a line window of", path, caught);
                setError(caught instanceof Error ? caught.message : String(caught));
            } finally {
                loadingRef.current = false;
                setLoading(false);
            }
        },
        [path],
    );

    useEffect(() => {
        setLines([]);
        setTotal(0);
        setFirstLine(0);
        setAtEof(false);
        void load(0);
    }, [load]);

    const mib = size / (1024 * 1024);

    return (
        <div className={"ave-large-viewer"} ref={containerRef} tabIndex={-1}>
            <div className={"ave-large-viewer__header"}>
                {t("ave.large.header", {
                    size: `${mib.toFixed(1)} MiB`,
                    lines: total || "?",
                })}
            </div>
            {error !== null ? (
                <div className={"ave-large-viewer__error"}>{error}</div>
            ) : (
                <div className={"ave-large-viewer__body"}>
                    <pre className={"ave-large-viewer__lines"}>
                        {lines.map((line, index) => (
                            <span key={index} className={"ave-large-viewer__line"}>
                                <span className={"ave-large-viewer__number"}>{index + 1}</span>
                                {line + "\n"}
                            </span>
                        ))}
                    </pre>
                    {!atEof && (
                        <button
                            type={"button"}
                            className={"ave-large-viewer__more"}
                            disabled={loading}
                            onClick={() => void load(firstLine)}
                        >
                            {loading ? t("ave.tab.loading") : t("ave.large.more")}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

export default LargeFileViewer;
