import "./ave-text.scss";
import React from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { useTranslation } from "react-i18next";

type AveTextProps = {
    tKey: string;
    noTranslate?: boolean;
    canSelect?: boolean;
} & React.HTMLAttributes<HTMLSpanElement>;

function AveText(
    {
        tKey,
        noTranslate = false,
        canSelect = true,
        className,
        ...props
    }: AveTextProps
) {
    const { t } = useTranslation();
    const text = noTranslate ? tKey : t(tKey);

    return (
        <span
            className={ combinedClassName("ave-text", className) }
            data-select={ canSelect }
            { ...props }
        >
            { text }
        </span>
    );
}

export default AveText;