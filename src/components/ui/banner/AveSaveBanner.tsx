import "./ave-save-banner.scss";
import { useEffect, useState } from "react";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";
import { useEntered } from "@lib/dom/motion.ts";
import type { DocMeta } from "@type/editor/doc.ts";

type AveSaveBannerProps = {
    meta: DocMeta;
};

/**
 * Non-blocking strip above the editor for a failed save, which needs retry.
 * Save conflicts are handled by the conflict dialog instead of a banner.
 *
 * The strip is animated on both ends: it grows out of a 0-height row so the
 * editor below it slides rather than jumps, and it is kept mounted for one exit
 * duration after the state clears so the collapse can play. Presence lives here
 * because the parent renders this component unconditionally.
 */
function AveSaveBanner({ meta }: AveSaveBannerProps) {
    const active = meta.saveState === "failed";

    // Kept mounted through the collapse, then dropped; `null` again until the
    // next state change.
    const [present, setPresent] = useState(active);

    // `false` until the first frame is painted, so the strip starts at 0 height
    // and the browser has a value to grow from.
    const entered = useEntered();

    useEffect(() => {
        if (active) {
            setPresent(true);
            return;
        }

        if (!present) return;

        const exitMs = stringToMilliseconds(getCssVar("--duration-overlay")) ?? 180;
        const timer = window.setTimeout(() => setPresent(false), exitMs);

        return () => window.clearTimeout(timer);
    }, [active, present]);

    if (!present) return null;

    return (
        <div
            className={"ave-save-banner"}
            data-open={active && entered}
            // The closing frame fades the text while the row collapses; the two
            // run together so the strip never shows half-emptied content.
            data-closing={!active}
            role={"status"}
        >
            <div className={"ave-save-banner__inner"}>
                <AveIcon name={"error"} size={"small"} />
                <AveText tKey={"ave.save.failed.title"} />
                <span className={"ave-save-banner__message"}>{meta.error ?? ""}</span>
            </div>
        </div>
    );
}

export default AveSaveBanner;
