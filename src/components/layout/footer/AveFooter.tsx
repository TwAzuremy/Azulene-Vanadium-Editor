import "./ave-footer.scss"
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCallback, useEffect, useState } from "react";

function AveFooter() {
    /**
     * Whether the sidebar is currently collapsed.
     *
     * Component-local state, deliberately **not** persisted to the config
     * store: collapse is a transient view preference that resets on reload.
     * Keeping it here means toggling it does not touch the backend at all —
     * no IPC, no disk write, no store notification. (Contrast with
     * `AveSidebar`'s theme toggle, which *does* persist because the theme is
     * expected to survive restarts.)
     */
    const [ collapse, setCollapse ] = useState(false);

    /**
     * Mirrors {@link collapse} onto `<html data-Collapse-sidebar>` so the stylesheet
     * can collapse the sidebar **and** whatever else needs to react to the
     * narrower layout (content area width, header offsets, etc.).
     *
     * The attribute lives on `document.documentElement` rather than on the
     * footer or sidebar because the collapse is a layout-wide concern:
     * descendant CSS — including elements in sibling subtrees — can select on
     * `[data-Collapse-sidebar="true"]` without prop-drilling the flag through
     * every intermediate component.
     *
     * `String(Collapse)` produces `"true"` / `"false"` (not `"1"` / `"0"` or an
     * empty attribute), so CSS rules should match on those literal values,
     * e.g. `[data-Collapse-sidebar="true"]`. Running this in an effect rather
     * than during render keeps the mutation out of React's render phase and
     * guarantees the attribute reflects committed state, not a discarded
     * render.
     */
    useEffect(() => {
        document.documentElement.dataset.collapseSidebar = String(collapse);
    }, [ collapse ]);

    /**
     * Flips {@link collapse}.
     *
     * Stable across renders (`[]` dependency): it only calls `setCollapse`, whose
     * identity React guarantees, so the callback can be safely handed to
     * memorized children or used in effect dependency arrays without
     * triggering re-runs. The functional-update form (`prev => !prev`) is
     * used so the toggle is correct even if the handler somehow fires twice
     * before a re-render — each call flips the *current* value rather than a
     * captured one.
     */
    const toggleCollapse = useCallback(() => {
        setCollapse(prev => !prev);
    }, [])

    return (
        <footer className={ "ave-footer" }>
            <AveTooltip tip={ <AveText tKey={ "app.collapse.sidebar" } /> }>
                <AveButton
                    className={ "collapse-button" }
                    clickAnimate={ "off" }
                    icon={ <AveIcon name={ "collapse" } size={ "small" } /> }
                    size={ "small" }
                    onClick={ toggleCollapse }
                />
            </AveTooltip>
            <AveDivider direction={ "vertical" } />
        </footer>
    );
}

export default AveFooter;