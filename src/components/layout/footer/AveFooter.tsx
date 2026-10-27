import "./ave-footer.scss";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCallback, useEffect, useState } from "react";

function AveFooter() {
    /**
     * Component-local, deliberately not persisted: collapse is a transient view
     * preference that resets on reload, so toggling it costs no IPC, disk write
     * or store notification. (The theme *is* persisted — see `AveSidebar`.)
     */
    const [collapse, setCollapse] = useState(false);

    /**
     * Mirrors {@link collapse} onto `<html data-collapse-sidebar="true|false">`,
     * which `ave-sidebar.scss` and `App.scss` select on to collapse the sidebar.
     *
     * The attribute sits on `document.documentElement` so any subtree can react
     * without prop-drilling the flag. `String(collapse)` yields the literal
     * `"true"` / `"false"`, so rules must match those exact values; the effect
     * keeps the mutation out of the render phase.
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
            <AveTooltip tip={<AveText tKey={"app.collapse.sidebar"} />}>
                <AveButton
                    className={"collapse-button"}
                    clickAnimate={"off"}
                    icon={<AveIcon name={"collapse"} size={"small"} />}
                    size={"small"}
                    onClick={toggleCollapse}
                />
            </AveTooltip>
            <AveDivider direction={"vertical"} />
        </footer>
    );
}

export default AveFooter;
