import "./ave-text.scss";
import React from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { useTranslation } from "react-i18next";

/**
 * Props of {@link AveText}. Native `<span>` attributes are forwarded; the three
 * props below are consumed here and never reach the DOM.
 *
 * `className` is merged with `ave-text`, and `children` are ignored — the
 * rendered text is always `tKey`.
 */
export type AveTextProps = {
    /** An i18next key, or the literal display text when {@link noTranslate} is set. */
    tKey: string;
    /**
     * Render {@link tKey} verbatim instead of passing it through `t()`: for user
     * content, already-translated backend strings and diagnostic labels.
     *
     * @default false
     */
    noTranslate?: boolean;
    /**
     * Whether the text can be selected, emitted as a `data-select` attribute
     * rather than an inline `user-select`.
     *
     * The actual rule lives in `ave-text.scss`, so themes override it uniformly;
     * restyling the component elsewhere must replicate that selector or
     * non-selectable text silently becomes selectable.
     *
     * @default true
     */
    canSelect?: boolean;
} & React.HTMLAttributes<HTMLSpanElement>;

/**
 * Themed, translatable text, rendered as a `<span>`.
 *
 * `tKey` goes through `useTranslation()`'s `t()` unless `noTranslate` is set. A
 * key missing from the active language pack falls back to i18next's default (the
 * key itself) — this component neither throws nor warns.
 */
function AveText({
    tKey,
    noTranslate = false,
    canSelect = true,
    className,
    ...props
}: AveTextProps) {
    const { t } = useTranslation();
    const text = noTranslate ? tKey : t(tKey);

    return (
        <span
            className={combinedClassName("ave-text", className)}
            data-select={canSelect}
            {...props}
        >
            {text}
        </span>
    );
}

export default AveText;
