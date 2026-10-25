import "./ave-button.scss";
import React, { ForwardedRef, forwardRef } from "react";
import { ComponentSize } from "@type/components/component.type";
import { combinedClassName } from "@features/element/idProcessing.ts";

/**
 * Visual style variants supported by {@link AveButton}.
 *
 * Kept local to this module (not exported) because they only describe what
 * the SCSS under `ave-button.scss` understands — `ave-button__variant--<v>`
 * is the class the stylesheet targets. Adding a variant requires both a new
 * member here and a matching rule there; exporting the type without the CSS
 * would let consumers reference a variant that renders unstyled.
 */
export type AveButtonVariant = 'primary' | 'transparent';

/**
 * Props accepted by {@link AveButton}.
 *
 * Extends {@link React.HTMLAttributes} so every native `<button>` attribute
 * (`type`, `aria-*`, `data-*`, `onMouseEnter`, …) is passed through to the
 * underlying element. Explicit props below take precedence over the spread
 * (`...props` is applied last, so native attrs *can* still override — see the
 * render body), and the component-specific props (`size`, `variant`, …) are
 * not forwarded to the DOM at all.
 */
type AveButtonProps = {
    /**
     * Size of the button.
     *
     * Maps to the CSS modifier `ave-button__size--<size>`. Defaults to
     * `"medium"` when not supplied, matching the default in the SCSS.
     */
    size?: ComponentSize;

    /**
     * Visual variant of the button.
     *
     * Maps to the CSS modifier `ave-button__variant--<variant>`. Defaults to
     * `"transparent"` when not supplied, so a plain `<AveButton />` looks
     * like an icon button on a matching background rather than a filled
     * primary action. Opt into `"primary"` for emphasized calls-to-action.
     */
    variant?: AveButtonVariant;

    /**
     * Optional icon element rendered alongside (or in place of) {@link text}.
     *
     * Any React element is accepted — typically an `<AveIcon />` or an inline
     * `<svg>`. Because it is a `ReactElement` (not a component type), the
     * caller controls its size/styling entirely; the button only positions
     * it.
     */
    icon?: React.ReactElement;

    /**
     * Where {@link icon} sits relative to {@link text}.
     *
     * Ignored unless both `icon` and `text` are supplied — a single element
     * has nothing to position against. Defaults to `"left"`, the
     * conventional reading order for icon-then-label buttons.
     */
    iconPosition?: 'left' | 'right';

    /**
     * Optional text content rendered inside the button.
     *
     * Typed as `ReactElement` rather than `string` so callers can pass styled
     * or translated nodes (e.g. `<Trans i18nKey="…" />`) without wrapping
     * them again. For simple cases `<AveButton text={<span>Save</span>} />`
     * works but `<AveButton>Save</AveButton>` does **not** — this component
     * does not render `children` (see the note on that below).
     */
    text?: React.ReactElement;

    /**
     * Disables the button.
     *
     * Passed to the native `<button disabled>` attribute, so the browser
     * handles the disabled cursor, focus exclusion, and click suppression —
     * the component does not need to intercept clicks. Combined with the
     * CSS `:disabled` rule in `ave-button.scss`.
     */
    disabled?: boolean;

    /**
     * Ref forwarded to the underlying `<button>` element.
     *
     * Declared here **in addition to** the `forwardRef` second argument so
     * the component works under both React 18 (where `ref` is not a regular
     * prop and must go through `forwardRef`) and React 19 (where `forwardRef`
     * is deprecated and `ref` is a normal prop). Runtime behavior is
     * identical either way; this field exists so the type checker accepts
     * `<AveButton ref={…} />` without a cast.
     *
     * Useful for focusing the button, measuring its size, or triggering
     * native methods (`click()`, `focus()`).
     */
    ref?: ForwardedRef<HTMLButtonElement>
} & React.HTMLAttributes<HTMLButtonElement>;

/**
 * Themed button with optional icon, text, and icon/text arrangement.
 *
 * ## Composition model
 *
 * Rather than relying on `children`, the button takes `icon` and `text` as
 * explicit props. That is deliberate: it lets the component enforce a
 * consistent inner layout (see {@link render}) and keeps the icon / label
 * pair as a recognized combination that future features (loading spinner,
 * tooltip, keyboard shortcut badge) can slot into without re-inspecting
 * `children`.
 *
 * The consequence is that **`children` is ignored** — passing content as
 * `<AveButton>Save</AveButton>` renders an empty button. Use
 * `<AveButton text={<span>Save</span>} />` instead.
 *
 * ## Ref forwarding
 *
 * `forwardRef` is used to pass `ref` through to the `<button>` element.
 * Combined with the `ref?` field on {@link AveButtonProps}, this supports
 * both React 18 (ref-as-second-arg) and React 19 (ref-as-regular-prop)
 * call sites without a wrapper.
 *
 * ## Class name composition
 *
 * The final `className` is built from four sources:
 *
 * 1. the base class `ave-button`,
 * 2. the size modifier `ave-button__size--<size>`,
 * 3. the variant modifier `ave-button__variant--<variant>`,
 * 4. the caller-supplied `className`, if any.
 *
 * {@link combinedClassName} joins them and filters out falsy entries, so an
 * omitted `className` does not produce a stray `"undefined"` token or extra
 * whitespace.
 *
 * ## Prop spread order
 *
 * `...props` is spread **last**, after `className`, `ref`, `onClick`, and
 * `disabled`. That means a caller can override `onClick` / `disabled` via the
 * spread if needed, but the values destructured explicitly (which already
 * come from the same object) win when both are present — because React uses
 * the last occurrence. In practice: destructured props win for the four
 * attributes listed above; everything else flows through untouched.
 *
 * @param props - See {@link AveButtonProps}.
 * @param ref - Forwarded ref to the underlying `<button>` element.
 *
 * @example
 * ```tsx
 * // Icon + label, default size and variant:
 * <AveButton icon={<AveIcon name="save" />} text={<span>Save</span>} />
 * ```
 *
 * @example
 * ```tsx
 * // Primary CTA with icon on the right:
 * <AveButton
 *     variant="primary"
 *     size="large"
 *     iconPosition="right"
 *     icon={<AveIcon name="arrow-right" />}
 *     text={<span>Continue</span>}
 *     onClick={handleContinue}
 * />
 * ```
 *
 * @example
 * ```tsx
 * // Icon-only button with an accessible name via title / aria-label:
 * <AveButton
 *     icon={<AveIcon name="close" />}
 *     aria-label="Close"
 * />
 * ```
 */
const AveButton: React.FC<AveButtonProps> = forwardRef<HTMLButtonElement, AveButtonProps>((
    {
        size = "medium",
        variant = "transparent",
        icon,
        iconPosition = 'left',
        text,
        disabled,
        className,
        onClick,
        ...props
    }, ref) => {
    /**
     * Chooses what to render inside the `<button>`.
     *
     * - **Both** `icon` and `text`: renders them in the order given by
     *   `iconPosition`. A fragment is used (not a wrapper) so the two
     *   children are direct flex items of the button — the SCSS controls
     *   their spacing and gap directly.
     * - **Only one** of them: returns it as-is, with no wrapper. This keeps
     *   the DOM minimal (important for icon-only buttons where an extra
     *   `<span>` would add a layer to style around).
     * - **Neither**: returns `undefined`, producing an empty `<button>`.
     *
     * The return type is `ReactElement | undefined` rather than
     * `ReactNode` because both inputs are `ReactElement | undefined` — the
     * only possible outputs are one of them or a fragment.
     */
    function render(): React.ReactElement | undefined {
        // No label → icon-only button (or empty if `icon` is also missing).
        if (!text) return icon;
        // Label without icon → text-only button.
        if (!icon) return text;

        // Both present: order determined by `iconPosition`. Fragment, not a
        // wrapper element, so both children remain direct children of the
        // `<button>` for flex/gap styling.
        return (
            <>
                { iconPosition === 'left' ? icon : text }
                { iconPosition === 'left' ? text : icon }
            </>
        )
    }

    return (
        <button
            // `combinedClassName` tolerates `undefined` in any position, so
            // the omitted `className` case produces just the two base classes.
            className={ combinedClassName(
                "ave-button",
                `ave-button__size--${ size }`,
                `ave-button__variant--${ variant }`,
                className) }
            ref={ ref }
            onClick={ onClick }
            disabled={ disabled }
            // Native attributes (`type`, `aria-*`, `data-*`, …) pass through.
            // Applied last, so a caller can override any of the explicit
            // props above by setting the same key on `props`.
            { ...props }
        >
            { render() }
        </button>
    );
});

export default AveButton;