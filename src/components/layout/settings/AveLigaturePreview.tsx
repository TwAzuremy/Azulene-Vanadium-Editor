import type { CSSProperties } from "react";
import { combinedClassName } from "@lib/dom/className.ts";
import { formatFontFamily } from "@/features/theme/fonts.ts";
import "./ave-ligature-preview.scss";

/**
 * Sequences that common programming fonts replace with a single ligature glyph.
 *
 * Kept as literals: the samples must show the raw characters, and a font that
 * ligates per `calt` (JetBrains Mono) or per `liga` (Fira Code) reacts to both.
 */
const LIGATURE_LINES = ["<= >= != !== == ===", "=> -> :: ++ -- && ||", "<< >> <=> ... /* */ //"];

type AveLigaturePreviewProps = {
    /** Family list being edited, in the plain form the settings field stores. */
    family: string;

    /** Size in pixels, matching the editor pane. */
    fontSize: number;

    /** Whether ligatures are enabled; flipping it shows the raw sequences. */
    ligatures: boolean;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * A monospace sample that makes the ligature toggle visible.
 *
 * Fonts disagree on the feature that drives ligatures (`liga` for Fira Code,
 * `calt` for JetBrains Mono), so the stylesheet toggles both instead of relying
 * on `font-variant-ligatures` alone.
 */
function AveLigaturePreview({
    family,
    fontSize,
    ligatures,
    className,
    ...props
}: AveLigaturePreviewProps) {
    const style: CSSProperties = {
        fontFamily: formatFontFamily(family) || undefined,
        fontSize: `${fontSize}px`,
    };

    return (
        <div
            className={combinedClassName("ave-ligature-preview", className)}
            data-ligatures={String(ligatures)}
            style={style}
            {...props}
        >
            {LIGATURE_LINES.map((line) => (
                <p key={line} className={"ave-ligature-preview__line"}>
                    {line}
                </p>
            ))}
        </div>
    );
}

export default AveLigaturePreview;
