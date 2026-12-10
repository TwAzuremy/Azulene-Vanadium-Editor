import "./ave-save-banner.scss";
import { useEffect, useRef, useState } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";
import { useEntered } from "@lib/dom/motion.ts";
import { overwriteDocument, reloadDocument } from "@features/editor/session.ts";
import type { DocMeta } from "@type/editor/doc.ts";

type AveSaveBannerProps = {
    meta: DocMeta;
};

/**
 * Non-blocking strip above the editor for states the status bar alone cannot
 * carry: a save conflict needs a decision, a failed save needs a retry.
 *
 * A conflict never overwrites anything by itself — both buttons are explicit.
 *
 * The strip is animated on both ends: it grows out of a 0-height row so the
 * editor below it slides rather than jumps, and it is kept mounted for one exit
 * duration after the state clears so the collapse can play. Presence lives here
 * because the parent renders this component unconditionally.
 */
function AveSaveBanner({ meta }: AveSaveBannerProps) {
    const active = meta.saveState === "conflict" || meta.saveState === "failed";

    // The kind the banner is showing, remembered across the closing render so the
    // copy does not swap out while the strip collapses.
    const kindRef = useRef<"conflict" | "failed">(
        meta.saveState === "conflict" ? "conflict" : "failed",
    );

    if (active) {
        kindRef.current = meta.saveState === "conflict" ? "conflict" : "failed";
    }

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

    // Remembered so the closing frame keeps the copy it opened with: the state
    // that ends the banner (saved, idle) must not swap the text mid-collapse.
    const conflict = kindRef.current === "conflict";

    return (
        <div
            className={"ave-save-banner"}
            data-kind={conflict ? "conflict" : "failed"}
            data-open={active && entered}
            // The closing frame fades the text while the row collapses; the two
            // run together so the strip never shows half-emptied content.
            data-closing={!active}
            role={"status"}
        >
            <div className={"ave-save-banner__inner"}>
                <AveIcon name={conflict ? "warning" : "error"} size={"small"} />
                <AveText tKey={conflict ? "ave.save.conflict.title" : "ave.save.failed.title"} />
                {conflict ? (
                    <>
                        <AveButton
                            text={<AveText tKey={"ave.save.conflict.overwrite"} />}
                            size={"small"}
                            onClick={() => void overwriteDocument(meta.path)}
                        />
                        <AveButton
                            text={<AveText tKey={"ave.save.conflict.reload"} />}
                            size={"small"}
                            onClick={() => void reloadDocument(meta.path)}
                        />
                    </>
                ) : (
                    <span className={"ave-save-banner__message"}>{meta.error ?? ""}</span>
                )}
            </div>
        </div>
    );
}

export default AveSaveBanner;
