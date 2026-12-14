import "./ave-footer.scss";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCallback, useEffect, useState } from "react";
import AveBreadcrumb from "@ui/breadcrumb/AveBreadcrumb.tsx";
import AveFileEol from "@layout/footer/AveFileEol.tsx";
import AveCursorPosition from "@layout/footer/AveCursorPosition.tsx";
import AveFileEncoding from "@layout/footer/AveFileEncoding.tsx";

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
            <AveFileEol />
            <AveFileEncoding />
            <AveCursorPosition />
        </footer>
    );
}

export default AveFooter;
