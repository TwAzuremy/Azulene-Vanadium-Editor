import "./ave-icon-toggle-button.scss";
import { ComponentSize } from "@type/components/component.type";
import { AveButtonVariant } from "@ui/button/AveButton.tsx";
import React, { ForwardedRef, forwardRef, memo, useEffect, useState } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";

/**
 * Props accepted by {@link AveIconToggleButton}.
 *
 * Extends {@link React.HTMLAttributes} for `<label>`, so native label
 * attributes (`id`, `style`, `aria-*`, `data-*`, event handlers, …) are
 * forwarded to the underlying `<label>`. The component-specific props below
 * are consumed to build classes / wire the checkbox and are **not** forwarded
 * to the DOM.
 *
 * @remarks
 * The generic used is `HTMLAttributes<HTMLLabelElement>`, not
 * `LabelHTMLAttributes<HTMLLabelElement>`. That means `htmlFor` is not in the
 * prop type — which is fine here, because the `<input>` is nested inside the
 * `<label>`, so clicking the label already activates the control. There is no
 * id to associate.
 */
type AveIconToggleButtonProps = {
    /**
     * Size of the button (icon scale, padding, hit area).
     *
     * Maps to `ave-icon-toggle-button__size--<size>`. Defaults to
     * `"medium"`; see {@link ComponentSize} for the allowed values.
     */
    size?: ComponentSize;

    /**
     * Visual variant, shared with {@link AveButton} so a toggle placed next to
     * a regular button matches it visually.
     *
     * Maps to `ave-icon-toggle-button__variant--<variant>`. Defaults to
     * `"primary"` — unlike `AveButton`, whose default is `"transparent"` —
     * because an icon toggle is typically the *active* control in its group,
     * so the emphasised style is the sensible default here.
     */
    variant?: AveButtonVariant;

    /**
     * Icon shown when the toggle is **off** (unchecked).
     *
     * Always rendered in the DOM alongside {@link activeIcon}; CSS reveals
     * exactly one of them based on the checkbox's `:checked` state (see the
     * component docs). The caller never has to swap icons manually.
     */
    icon: React.ReactElement;

    /**
     * Icon shown when the toggle is **on** (checked).
     *
     * Visually distinct from {@link icon} (e.g. an outlined vs. filled
     * variant of the same glyph) so the state is readable without relying on
     * color alone.
     */
    activeIcon: React.ReactElement;

    /**
     * Requested checked state.
     *
     * Acts as **both** the initial value and a controlled override:
     * - passed once at mount → the component manages its own state afterward
     *   (uncontrolled usage),
     * - kept in sync by the parent via {@link onChecked} → every prop change is
     *   mirrored into the component (controlled usage).
     *
     * See the "Controlled vs. uncontrolled" section of the component docs for
     * the exact semantics and the caveat about rejected toggles.
     */
    isActive?: boolean;

    /**
     * Disables the toggle.
     *
     * Applied to the nested `<input type="checkbox">` only. The `<label>`
     * itself is not marked `disabled` (labels have no such attribute); the
     * disabled *appearance* is driven by CSS selectors that key off the
     * nested input's `:disabled` state. Clicks on the label stop propagating
     * to the input, so the toggle cannot be flipped while disabled.
     */
    disabled?: boolean;

    /**
     * Whether to enable the toggle's click animation.
     *
     * Rendered as `data-animate="on" | "off"` on the outer `<label>` — **not**
     * on the inner `<input>`. The animation itself (what it looks like, how
     * long it lasts, which pseudo-class triggers it) is defined entirely in
     * `ave-icon-toggle-button.scss`; this component only sets the flag and
     * contains no animation code.
     *
     * Defaults to `'on'`, matching {@link AveButton}. Turn it off where motion
     * would be distracting or where the icon swap already provides feedback
     * — e.g. a toggle that changes its glyph on click already signals the
     * change visually.
     *
     * ## Why `'on' | 'off'` instead of `boolean`
     *
     * A `boolean` would render as `data-animate="true"` / `data-animate="false"`
     * — both **truthy strings** under CSS attribute selectors. Rules written
     * as `[data-animate]` (presence) or `[data-animate="true"]` would match
     * both states, and the "off" case would silently animate. Explicit
     * `'on'` / `'off'` literals let the SCSS match exactly one value per
     * state, and leave room to add named variants (`'pulse'`, `'pop'`, …)
     * later without a breaking type change.
     *
     * ## Interaction with `disabled`
     *
     * The flag is set on the `<label>`, but `disabled` lives on the inner
     * `<input>`. That means CSS keying off the label's own `:active` will
     * still match when the label is pressed while the checkbox is disabled —
     * browsers do fire `:active` on a label even when its associated control
     * is disabled. To suppress the animation in the disabled state, the SCSS
     * must key off the input (`:has(input:disabled)` or a sibling
     * combinator), not just `:active` on the label. Verify this when styling
     * the disabled look.
     *
     * @default 'on'
     */
    clickAnimate?: 'on' | 'off';

    /**
     * Called when the user flips the toggle.
     *
     * Invoked **before** the internal state is updated, so a parent that
     * wants to reject the change by not updating {@link isActive} still
     * observes the attempted value. Optional — omit it for pure uncontrolled
     * usage.
     *
     * @param checked - The new checked state requested by the user.
     */
    onChecked?: (checked: boolean) => void;

    /**
     * Ref forwarded to the `<label>` element (**not** the inner `<input>`).
     *
     * If a caller needs to focus or otherwise reach the underlying checkbox,
     * use `labelRef.current.control` (the standard `HTMLLabelElement.control`
     * accessor) rather than expecting this ref to expose the input directly.
     * This is deliberate: the label is the visible, sized element the caller
     * is most likely to need (measure, position, animate).
     */
    ref?: ForwardedRef<HTMLLabelElement>;
} & React.HTMLAttributes<HTMLLabelElement>;

/**
 * Icon-only toggle button built from a `<label>` + hidden checkbox, with a
 * CSS-driven click animation.
 *
 * ## Accessibility model
 *
 * The visible element is a `<label>` wrapping a real
 * `<input type="checkbox">`. The input is hidden with CSS, but remains in the
 * accessibility tree, so:
 *
 * - screen readers announce the widget as a **checkbox** with its checked
 *   state (because that is what it is, semantically),
 * - keyboard interaction works for free (Tab to focus, Space to toggle) —
 *   browsers route both to the hidden input via the label,
 * - clicking anywhere on the label activates the checkbox, so the whole
 *   button surface is the hit target without extra JS.
 *
 * Using a `<div role="checkbox">` would require reimplementing all of the
 * above (keyboard handling, ARIA state mirroring, focus styling); the
 * label-wrapping approach gets it from the platform.
 *
 * ## Two icons, one visible
 *
 * {@link AveIconToggleButtonProps.icon} and
 * {@link AveIconToggleButtonProps.activeIcon} are **both always in the DOM**.
 * CSS decides which one is visible using the checked state of the nested
 * input (via `.input:checked ~ .icon-*` or `:has()`). That is why this
 * component never conditionally renders one or the other: the swap is a pure
 * CSS concern, so it works without a re-render and cannot desync from the
 * checkbox's actual state.
 *
 * A consequence: both icons must be **stable elements** (not conditional
 * expressions that render `null`), otherwise the CSS sibling selectors have
 * nothing to target. In practice, they are always `<AveIcon />` or similar.
 *
 * ## Click animation
 *
 * {@link AveIconToggleButtonProps.clickAnimate} is forwarded to the outer
 * `<label>` as `data-animate="on" | "off"`, and the animation itself is
 * implemented entirely in `ave-icon-toggle-button.scss`. This component does
 * not track clicks, run timers, or manage animation state — it only emits
 * the flag, mirroring `AveButton`'s approach so both controls animate
 * consistently.
 *
 * Note that `data-animate` lives on the **label**, while `disabled` lives on
 * the **input**. See the `clickAnimate` prop docs for what that implies for
 * suppressing the animation in the disabled state.
 *
 * ## Controlled vs. uncontrolled
 *
 * The internal state starts from {@link AveIconToggleButtonProps.isActive}
 * and is re-synced whenever that prop changes (via the `useEffect` below).
 * {@link AveIconToggleButtonProps.onChecked} is called on every user flip,
 * **before** the internal state is updated. This supports two usage patterns:
 *
 * - **Uncontrolled** — pass `isActive` once as a default and omit `onChecked`.
 *   The component manages itself; the parent does not need to track the
 *   state.
 * - **Controlled** — pass `isActive` and update it in `onChecked`. The prop
 *   change flows back in via the effect, so the component mirrors the
 *   parent's state on every render.
 *
 * See the `@remarks` below for the one case where these two modes differ
 * observably.
 *
 * ## Why `memo(forwardRef(...))`, in that order
 *
 * `memo` must wrap `forwardRef` (not the other way around): `forwardRef`
 * returns a component that already accepts a ref, and `memo` needs to sit on
 * the *outside* to short-circuit renders based on props. Inverting them would
 * drop the ref on the floor. `AveIconToggleButton` is memoized because it is
 * typically used in icon toolbars / rows, where sibling re-renders are
 * frequent and each toggle's props are stable — the shallow comparison pays
 * for itself.
 *
 * ## Class name composition
 *
 * `ave-icon-toggle-button` + size modifier + variant modifier +
 * caller-supplied `className`. `combinedClassName` filters out falsy entries,
 * so an omitted `className` does not produce an `undefined` token.
 *
 * @param props - See {@link AveIconToggleButtonProps}.
 * @param ref - Forwarded to the `<label>`, not the `<input>`.
 * @returns The rendered `<label>` element (with the hidden checkbox and both
 *   icons nested inside).
 *
 * @remarks
 * **Rejected toggles leave the local state ahead of the prop.** When the
 * parent is controlling the component but chooses *not* to accept a toggle
 * (e.g. it keeps `isActive` at its previous value), the component's internal
 * `isChecked` has already been set to the new value by the click handler, and
 * the effect will not run because `isActive` did not change. The visual state
 * therefore follows the click, not the prop, until the next time `isActive`
 * actually changes. This is inherent to the "internal state + prop sync"
 * pattern: the component cannot distinguish "parent accepted, prop will
 * update next render" from "parent rejected, prop will not update". If you
 * need strict controlled semantics (parent always wins), pass `isActive` and
 * do **not** rely on the internal state — or make `onChecked` throw / ignore
 * to communicate rejection and add an explicit reset mechanism. In practice
 * this pattern is fine for optimistic toggles and is what most UI kits use;
 * just do not assume the prop is authoritative on every render.
 *
 * **The disabled appearance is entirely CSS-driven.** `disabled` reaches only
 * the inner `<input>`. The component relies on the stylesheet to dim the
 * label / icons via a `:has(:disabled)` or sibling-combinator rule. If you
 * restyle the component elsewhere without replicating that selector, a
 * disabled toggle will look enabled.
 *
 * @example
 * ```tsx
 * // Uncontrolled: toggle manages its own state.
 * <AveIconToggleButton
 *     icon={<AveIcon name="moon" />}
 *     activeIcon={<AveIcon name="sun" />}
 * />
 * ```
 *
 * @example
 * ```tsx
 * // Controlled: parent tracks the state.
 * const [isDark, setDark] = useState(false);
 * <AveIconToggleButton
 *     icon={<AveIcon name="moon" />}
 *     activeIcon={<AveIcon name="sun" />}
 *     isActive={isDark}
 *     onChecked={setDark}
 * />
 * ```
 *
 * @example
 * ```tsx
 * // Click animation disabled — the icon swap alone signals the change.
 * <AveIconToggleButton
 *     icon={<AveIcon name="pin-outline" />}
 *     activeIcon={<AveIcon name="pin-filled" />}
 *     clickAnimate="off"
 * />
 * ```
 */
const AveIconToggleButton =
    memo(forwardRef<HTMLLabelElement, AveIconToggleButtonProps>((
        {
            size = "medium",
            variant = "primary",
            icon,
            activeIcon,
            isActive = false,
            disabled = false,
            clickAnimate = "on",
            onChecked,
            className,
            ...props
        }, ref
    ) => {
        // Internal mirror of the checked state. Initialised from the prop so
        // uncontrolled usage works; kept in sync with the prop via the effect
        // below for controlled usage. See the "Controlled vs. uncontrolled"
        // section in the component docs.
        const [ isChecked, setIsChecked ] = useState(isActive);

        function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
            const checked = e.currentTarget.checked;

            // Notify the parent first, so a controlling parent sees the
            // intended value before we commit it locally. Then update local
            // state: this is what makes uncontrolled usage work (no prop
            // change ever arrives, but the toggle still flips).
            onChecked?.(checked);
            setIsChecked(checked);
        }

        // Prop → state sync for controlled usage. Runs on mount as well, so
        // an initial `isActive` of `true` lands correctly; and it also covers
        // the "prop updated externally" case (e.g. a parent resetting the
        // toggle).
        useEffect(() => {
            setIsChecked(isActive);
        }, [ isActive ]);

        return (
            <label
                className={ combinedClassName(
                    "ave-icon-toggle-button",
                    `ave-icon-toggle-button__size--${ size }`,
                    `ave-icon-toggle-button__variant--${ variant }`,
                    className
                ) }
                data-animate={ clickAnimate }
                ref={ ref }
                { ...props }
            >
                <input type="checkbox" checked={ isChecked } onChange={ handleChange } disabled={ disabled } />
                { icon }
                { activeIcon }
            </label>
        )

    }))

export default AveIconToggleButton;