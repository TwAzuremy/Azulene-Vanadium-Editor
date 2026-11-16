import "./ave-footer.scss";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCallback, useEffect, useState } from "react";
import AveBreadcrumb from "@ui/breadcrumb/AveBreadcrumb.tsx";
import { useCaretStore } from "@/stores/caret.ts";
import { useDocStore } from "@/stores/doc.ts";
import { useTabStore } from "@/stores/tab.ts";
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
 * Reads the collapse flag already present on `<html>`, if any, so mounting this
 * component never clobbers a value set elsewhere — e.g. by a future persistence
 * layer that restores the preference before first paint, or by SSR markup.
 *
 * Missing or unparseable → `false`, matching the pre-persist default. Guarded on
 * `document` so importing this module outside a browser (tests, SSR) is safe.
 */
function readInitialCollapse(): boolean {
    if (typeof document === "undefined") return false;
    return document.documentElement.dataset.collapseSidebar === "true";
}

function AveFooter() {
    /**
     * Component-local, deliberately not persisted *by this component*: collapse
     * is a transient view preference that resets on reload, so toggling it costs
     * no IPC, disk write or store notification. (The theme *is* persisted — see
     * `AveSidebar`.)
     *
     * Seeded from the DOM attribute (see {@link readInitialCollapse}) so a value
     * written before mount is respected rather than overwritten. Today nothing
     * pre-sets it, so behavior is unchanged; the seeding exists so adding a
     * persistence layer later does not silently lose the restored value on the
     * first frame.
     */
    const [collapse, setCollapse] = useState(readInitialCollapse);

    /**
     * Mirrors {@link collapse} onto `<html data-collapse-sidebar="true|false">`,
     * which `ave-sidebar.scss` and `App.scss` select on to collapse the sidebar.
     *
     * The attribute sits on `document.documentElement` so any subtree can react
     * without prop-drilling the flag. `String(collapse)` yields the literal
     * `"true"` / `"false"`, so rules must match those exact values; the effect
     * keeps the mutation out of the render phase.
     *
     * Because the state is seeded from the same attribute, the first run writes
     * back the value it just read — idempotent on mount.
     */
    useEffect(() => {
        document.documentElement.dataset.collapseSidebar = String(collapse);
    }, [collapse]);

    /**
     * Flips {@link collapse}. Stable (`[]` dependency), and the functional
     * update makes it correct even if it fires twice before a re-render.
     */
    const toggleCollapse = useCallback(() => {
        setCollapse((prev) => !prev);
    }, []);

    const activeTabId = useTabStore((state) => state.activeTabId);
    const meta = useDocStore((state) =>
        activeTabId === null ? undefined : state.docs[activeTabId],
    );
    const caret = useCaretStore((state) => state.caret);

    // Both readouts describe the file in the editor: without an open document
    // they are omitted together with their dividers.
    const encoding =
        meta !== undefined && meta.phase === "ready" ? ENCODING_LABELS[meta.encoding] : null;
    const cursor =
        caret !== null && activeTabId !== null && caret.path === activeTabId
            ? `${caret.line}:${caret.column}`
            : null;

    return (
        <footer className={"ave-footer"}>
            <AveTooltip
                tip={
                    <AveText
                        tKey={
                            collapse ? "ave.footer.sidebar.expand" : "ave.footer.sidebar.collapse"
                        }
                    />
                }
            >
                <AveButton
                    className={"ave-footer__collapse-button"}
                    clickAnimate={"off"}
                    icon={<AveIcon name={"collapse"} size={"small"} />}
                    size={"small"}
                    onClick={toggleCollapse}
                />
            </AveTooltip>
            <AveDivider direction={"vertical"} />
            <AveBreadcrumb />
            <AveDivider direction={"vertical"} />
            {encoding !== null && (
                <span className={"file-encoding"}>{encoding}</span>
            )}
            <AveDivider direction={"vertical"} />
            {cursor !== null && (
                <span className={"cursor-position"}>{cursor}</span>
            )}
        </footer>
    );
}

export default AveFooter;
