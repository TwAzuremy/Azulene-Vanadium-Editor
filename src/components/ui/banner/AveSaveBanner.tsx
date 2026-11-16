import "./ave-save-banner.scss";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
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
 */
function AveSaveBanner({ meta }: AveSaveBannerProps) {
    if (meta.saveState !== "conflict" && meta.saveState !== "failed") return null;

    const conflict = meta.saveState === "conflict";

    return (
        <div className={"ave-save-banner"} data-kind={conflict ? "conflict" : "failed"}>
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
    );
}

export default AveSaveBanner;
