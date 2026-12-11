import type { CSSProperties } from "react";
import { combinedClassName } from "@lib/dom/className.ts";
import { formatFontFamily } from "@/features/theme/fonts.ts";
import "./ave-font-preview.scss";

/** Latin and digit samples; kept literal because they show the glyphs themselves. */
const LATIN_LOWER = "abcdefghijklmnopqrstuvwxyz";
const LATIN_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";

/**
 * 中文字形样字，按覆盖层级挑选：
 * - 字面大小与基本笔画：一、永（永字八法，检查八种基本笔画是否齐全）；
 * - 结构与对称：国（包围）、谢（左右）、字（上下）、森（品字叠合）、囍（左右对称的双喜）；
 * - 极繁字形：龘（36 画）、鬱（29 画）；繁体字：龍；
 * - 扩展 A 区：䶮；
 * - 仅 GBK 收录：玥、镆、燚、赟、冇（赟是人名常用字，冇是粤语用字）；
 * - 一简对多繁：苹（对应「蘋」等多个繁体字形）；
 * - 表意数字零：〇（U+3007，并非汉字，却需要中文字体提供字形）；
 * - 四字节平面：𠮷（扩展 B）、𬌗（扩展 E），只有真正支持四字节的字体才能显示。
 */
const CJK_SAMPLE = "一永国谢字森龘鬱龍䶮玥镆燚苹〇囍𠮷𬌗赟冇";

type AveFontPreviewProps = {
    /** Family list being edited, in the plain form the settings field stores. */
    family: string;

    /** Optional size override, in pixels (the editor preview follows its size). */
    fontSize?: number;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * Glyph samples that make a font choice visible before it is saved.
 *
 * The lines are deliberately not translated: they exist to show that the family
 * actually resolves. Each line stays single-line and ellipsized so a family that
 * widens the sample is obvious instead of reflowing the settings row.
 */
function AveFontPreview({ family, fontSize, className, ...props }: AveFontPreviewProps) {
    const style: CSSProperties = {
        fontFamily: formatFontFamily(family) || undefined,
        fontSize: fontSize === void 0 ? undefined : `${fontSize}px`,
    };

    return (
        <div className={combinedClassName("ave-font-preview", className)} style={style} {...props}>
            <p className={"ave-font-preview__line"}>{LATIN_LOWER}</p>
            <p className={"ave-font-preview__line"}>{LATIN_UPPER}</p>
            <p className={"ave-font-preview__line"}>{DIGITS}</p>
            <p className={"ave-font-preview__line"}>{CJK_SAMPLE}</p>
        </div>
    );
}

export default AveFontPreview;
