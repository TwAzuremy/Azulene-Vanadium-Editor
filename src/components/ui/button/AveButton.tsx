import "./ave-button.scss";
import React, { ForwardedRef, forwardRef } from "react";
import { ComponentSize } from "@type/components/component.type";
import { combinedClassName } from "@features/element/idProcessing.ts";

/**
 * Visual style variants supported by {@link AveButton}.
 *
 * Maps to the CSS modifier `ave-button__variant--<variant>` in
 * `ave-button.scss`. **Exported** so other button-shaped components can reuse
 * the same variant set — e.g. `AveIconToggleButton` imports it to keep its
 * styling aligned with `AveButton` next to it. Adding a variant therefore
 * requires both a new member here and a matching rule in every stylesheet that
 * consumes the type; a variant present in the type but absent from a
 * stylesheet will render unstyled in that component.
 */
export type AveButtonVariant = 'primary' | 'transparent';

/**
 * Props accepted by {@link AveButton}.
 *
 * Extends {@link React.HTMLAttributes} for `<button>`, so native attributes
 * (`type`, `disabled`, `aria-*`, `data-*`, `onMouseEnter`, …) are accepted and
 * forwarded to the underlying element. Only the props destructured in the
 * component body (`size`, `variant`, `icon`, `iconPosition`, `text`,
 * `clickAnimate`, `className`, `onClick`) are intercepted; everything else —
 * including `disabled` — flows through the trailing `...props` spread and
 * reaches the native `<button>` untouched.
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
     * Whether to enable the button's click animation.
     *
     * Rendered as the `data-animate` attribute on the `<button>`
     * (`data-animate="on"` / `data-animate="off"`), so the actual animation
     * — what it looks like and how long it lasts — is entirely defined in
     * `ave-button.scss`. This component only sets the flag; it contains no
     * animation code of its own.
     *
     * Defaults to `'on'`, so every button animates unless explicitly opted
     * out. Turn it off for buttons where motion would be distracting or
     * where the surrounding layout already provides feedback — e.g. buttons
     * inside a rapid-fire toolbar, or a button whose own visual state changes
     * on click (a toggle, a menu trigger).
     *
     * ## Why `'on' | 'off'` instead of `boolean`
     *
     * A `boolean` prop would render as `data-animate={true}` →
     * `data-animate="true"` in the DOM — a **truthy string** under CSS
     * attribute selectors. Rules written as `[data-animate]` (presence) or
     * `[data-animate="true"]` would then both match, and the "off" case
     * (`data-animate="false"`, also truthy) would silently animate. Using
     * explicit `'on'` / `'off'` strings makes the DOM value self-describing
     * and lets the SCSS match exactly one literal per state. It also leaves
     * room to add named animation variants later (`'pulse'`, `'scale'`, …)
     * without a breaking type change.
     *
     * ## Interaction with `disabled`
     *
     * This prop only sets the flag. Whether a **disabled** button still
     * animates is decided by the stylesheet — typically it will not, if the
     * animation keys off `:active` (disabled buttons never enter the `:active`
     * state). The component does not force `clickAnimate="off"` when
     * `disabled` is set; if you rely on that combination, verify the SCSS.
     *
     * @default 'on'
     */
    clickAnimate?: 'on' | 'off';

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
 * Themed button with optional icon, text, icon/text arrangement, and a CSS
 * click animation.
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
 * ## Click animation
 *
 * {@link AveButtonProps.clickAnimate} is forwarded to the DOM as
 * `data-animate="on" | "off"`, and the animation itself is implemented
 * entirely in `ave-button.scss`. This component does not track clicks, run
 * timers, or manage animation state — it only emits the flag. That keeps the
 * button free of state, avoids re-renders on click, and lets the animation be
 * restyled or disabled app-wide by editing one stylesheet rather than every
 * call site.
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
 * The component destructures `className`, `onClick`, and the visual props,
 * then spreads `...props` **last** onto the `<button>`. Attributes that were
 * destructured are applied explicitly and are **not** present in the spread,
 * so there is no double-application for them. Everything else — including
 * `disabled`, `type`, `aria-*`, `data-*`, and native event handlers — reaches
 * the `<button>` via the spread and behaves exactly as on a plain `<button>`.
 *
 * In particular, `disabled` is **not** a declared prop of this component; it
 * is inherited from {@link React.HTMLAttributes} and forwarded through the
 * spread, so the browser's native disabled semantics (focus exclusion, click
 * suppression, `:disabled` styling) apply unchanged.
 *
 * @param props - See {@link AveButtonProps}.
 * @param ref - Forwarded ref to the underlying `<button>` element.
 *
 * @example
 * ```tsx
 * // Icon + label, default size, variant, and click animation:
 * <AveButton icon={<AveIcon name="save" />} text={<span>Save</span>} />
 * ```
 *
 * @example
 * ```tsx
 * // Primary CTA with icon on the right, click animation disabled:
 * <AveButton
 *     variant="primary"
 *     size="large"
 *     iconPosition="right"
 *     icon={<AveIcon name="arrow-right" />}
 *     text={<span>Continue</span>}
 *     clickAnimate="off"
 *     onClick={handleContinue}
 * />
 * ```
 *
 * @example
 * ```tsx
 * // Icon-only button with an accessible name via aria-label:
 * <AveButton
 *     icon={<AveIcon name="close" />}
 *     aria-label="Close"
 * />
 * ```
 *
 * @example
 * ```tsx
 * // Disabled state comes from the native attribute:
 * <AveButton text={<span>Submit</span>} disabled />
 * ```
 */
const AveButton: React.FC<AveButtonProps> = forwardRef<HTMLButtonElement, AveButtonProps>((
    {
        size = "medium",
        variant = "transparent",
        icon,
        iconPosition = 'left',
        text,
        clickAnimate = 'on',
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
            className={ combinedClassName(
                "ave-button",
                `ave-button__size--${ size }`,
                `ave-button__variant--${ variant }`,
                className) }
            data-animate={ clickAnimate }
            ref={ ref }
            onClick={ onClick }
            { ...props }
        >
            { render() }
        </button>
    );
});

export default AveButton;