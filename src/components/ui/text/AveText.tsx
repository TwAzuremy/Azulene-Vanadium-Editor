import "./ave-text.scss";
import React from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { useTranslation } from "react-i18next";

/**
 * Props accepted by {@link AveText}.
 *
 * Extends {@link React.HTMLAttributes} for `<span>`, so native span
 * attributes (`id`, `style`, `aria-*`, `data-*`, event handlers, …) are
 * forwarded to the underlying element. The three component-specific props
 * below are consumed by the component and **not** forwarded to the DOM.
 */
export type AveTextProps = {
    /**
     * The text to render — either an i18next translation key or a literal
     * string, depending on {@link noTranslate}.
     *
     * Named `tKey` because the common case is a translation key, but it is
     * **not** required to be one: with `noTranslate` set, the same string is
     * used as literal display text. This dual role is why the prop is not
     * called `key` (reserved by React) or `children` (would allow arbitrary
     * nodes, defeating the point of a *text* component).
     */
    tKey: string;
    /**
     * When `true`, {@link tKey} is rendered verbatim instead of being passed
     * through i18next's `t()`.
     *
     * Use for user-supplied content, already-translated strings received from
     * the backend, or diagnostic labels that must not be touched by the
     * translation layer. Defaults to `false`, i.e. translation is on.
     *
     * @default false
     */
    noTranslate?: boolean;
    /**
     * Whether the rendered text can be selected by the user.
     *
     * Applied as a `data-select` attribute on the `<span>` rather than an
     * inline `user-select` style, so the actual CSS rule lives in
     * `ave-text.scss` and themes can override it uniformly. Defaults to
     * `true`.
     *
     * @default true
     */
    canSelect?: boolean;
} & React.HTMLAttributes<HTMLSpanElement>;

/**
 * Themed, translatable text, rendered as a `<span>`.
 *
 * Wraps a single string in a styled `<span>` and routes it through i18next
 * unless {@link AveTextProps.noTranslate} is set. Use it for any display text
 * that should respect the app theme and localisation — headings, labels,
 * inline copy — rather than raw strings or ad-hoc `<span>`s.
 *
 * ## Why a component for this
 *
 * Centralises three concerns that otherwise get re-implemented at every call
 * site:
 *
 * - **Translation** — `t(tKey)` vs. the literal string, driven by a prop
 *   instead of an `if` at the call site.
 * - **Theme-aware styling** — the `ave-text` class is the single hook for
 *   typography and colour rules that follow the active theme.
 * - **Selection policy** — `canSelect` maps to a `data-select` attribute, so
 *   "this text must not be copyable" is a prop rather than a bespoke style.
 *
 * ## Translation
 *
 * By default the string is passed to `useTranslation()`'s `t()`. A key that
 * is missing from the active language pack yields i18next's fallback (the key
 * itself, by default) — this component does not throw or warn. To render
 * literal text (user content, backend-provided strings, identifiers), set
 * {@link AveTextProps.noTranslate}.
 *
 * ## Selection
 *
 * {@link AveTextProps.canSelect} is rendered as `data-select="true"` or
 * `data-select="false"` and does **not** set `user-select` inline. The rule
 * lives in `ave-text.scss`; if you restyle the component elsewhere, replicate
 * the selector or non-selectable text will become selectable.
 *
 * ## Native attributes
 *
 * Everything not consumed by the component (`id`, `style`, `aria-*`,
 * `data-*`, event handlers, …) is spread onto the `<span>`, so `AveText` can
 * be used as a drop-in `<span>` with theming and translation on top.
 *
 * @param tKey - The text to render
 * @param noTranslate - Whether to take it from the language file.
 * @param canSelect - Whether the text can be selected.
 * @param className
 * @param props - See {@link AveTextProps}.
 * @returns The rendered `<span>`.
 *
 * @example
 * ```tsx
 * // Translated text (the common case):
 * // Display: Azulene V
 * <AveText tKey="app.name" />
 * ```
 *
 * @example
 * ```tsx
 * // Literal text, bypassing the translation layer:
 * // Display: app.name
 * <AveText tKey={app.name} noTranslate />
 * ```
 *
 * @example
 * ```tsx
 * // Non-selectable label (e.g. chrome that should not be copied):
 * <AveText tKey="window-control.minimize" canSelect={false} />
 * ```
 */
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
    // Single point where the translation / skip decision is made. Hoisted out of
    // the JSX so the `<span>` body stays a plain `{ text }`.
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