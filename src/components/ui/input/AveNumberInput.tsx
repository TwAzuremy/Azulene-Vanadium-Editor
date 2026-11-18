import "./ave-number-input.scss";
import React, { forwardRef, useState } from "react";
import { ComponentSize } from "@type/components/component.type.ts";
import { combinedClassName } from "@lib/dom/className.ts";
import AveButton from "../button/AveButton";
import AveIcon from "@ui/icon/AveIcon.tsx";

/** Value used when an uncontrolled input gets no `defaultValue`. */
const FALLBACK_VALUE = 0;

/** Value used when `step` is not set. */
const DEFAULT_STEP = 1;

/**
 * Text a manual edit may hold while it is still incomplete: an optional minus
 * sign, digits, and at most one decimal point. Everything else is rejected on
 * the way in, so the draft never becomes something `Number()` reads as `NaN`
 * for a surprising reason.
 */
const DRAFT_PATTERN = /^-?\d*(?:\.\d*)?$/;

/**
 * Props for {@link AveNumberInput}.
 *
 * Native `<input>` attributes are forwarded to the real `<input>` except the
 * ones redefined here: `type` (always text, so the browser never shows its own
 * spinner), `value` / `defaultValue` (paired with {@link AveNumberInputProps.onChange}),
 * `className` (applies to the box, not the inner input), and `min` / `max` /
 * `step`, which keep their numeric meaning but accept `null` for "unbounded".
 */
export type AveNumberInputProps = {
    /**
     * Visual size of the box and both step buttons.
     *
     * @default "medium"
     */
    size?: ComponentSize;

    /**
     * Controlled value. The box only shows what this prop says:
     * {@link AveNumberInputProps.onChange} still reports the requested value, so
     * a parent that rejects a change leaves the number untouched.
     */
    value?: number;

    /**
     * Initial value of an uncontrolled box; ignored when `value` is set.
     * Clamped and rounded to the `min` / `max` / `step` grid on mount.
     *
     * @default 0
     */
    defaultValue?: number;

    /**
     * Lowest allowed value, or `null` for no lower bound. The first step that
     * would cross it stops at `min` instead of skipping over it.
     *
     * @default null
     */
    min?: number | null;

    /**
     * Highest allowed value, or `null` for no upper bound.
     *
     * @default null
     */
    max?: number | null;

    /**
     * Amount added by the plus button and the `ArrowUp` key (the minus button
     * and `ArrowDown` subtract it), so a negative step simply swaps the two
     * directions. Must not be `0`, but may be fractional.
     *
     * @default 1
     */
    step?: number;

    /**
     * Whether the number can be typed in directly. When `false` the field is
     * read-only and only the buttons and arrow keys change it.
     *
     * @default false
     */
    allowManual?: boolean;

    /**
     * Called with the clamped value after a step, a manual commit, or an arrow
     * key. Not called when the requested value is already the current one
     * (e.g. pressing plus at `max`).
     */
    onChange?: (value: number) => void;

    /** Applied to the box that holds the field and both buttons. */
    className?: string;
} & Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "size" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step" | "className"
>;

/** Number of digits after the decimal point, i.e. the rounding unit of a value. */
function decimalPlaces(value: number): number {
    if (!Number.isFinite(value)) return 0;

    const text = String(value);
    const dot = text.indexOf(".");

    // Exponents (`1e-7`) carry no meaningful digit count here; treat them as whole.
    return dot === -1 || text.includes("e") ? 0 : text.length - dot - 1;
}

/**
 * Numeric stepper: a centred number flanked by minus/plus buttons.
 *
 * `onChange` always reports a clamped, rounded value, so repeated clicks never
 * drift into `0.30000000000000004` and never leave the `min`–`max` range. A
 * negative `step` flips the pair: plus then decreases, minus increases.
 *
 * The inner field is a plain text input rather than `type="number"`: the native
 * spinner duplicates the buttons, and its `value` handling makes a partially
 * typed draft (just `-`, or `1.`) impossible to keep in React state. With
 * `allowManual` the draft is kept as text and only parsed on Enter or blur, so
 * an invalid entry silently reverts to the previous number.
 *
 * `...props` is spread onto the inner `<input>`, so `id`, `name`, `aria-label`,
 * `disabled` and `onBlur`/`onKeyDown` keep plain-HTML semantics; the component's
 * own handlers run first and defer to `event.defaultPrevented`.
 *
 * @example
 * ```tsx
 * <AveNumberInput min={1} max={64} step={2} defaultValue={8} allowManual />
 * ```
 */
const AveNumberInput = forwardRef<HTMLInputElement, AveNumberInputProps>(function AveNumberInput(
    {
        size = "medium",
        value,
        defaultValue = FALLBACK_VALUE,
        min = null,
        max = null,
        step = DEFAULT_STEP,
        allowManual = false,
        onChange,
        className,
        disabled,
        onBlur,
        onFocus,
        onKeyDown,
        ...props
    },
    ref,
) {
    if (!Number.isFinite(step) || step === 0) {
        throw new Error("[AveNumberInput] `step` must be a finite number other than 0.");
    }

    /** Digits kept when rounding: the coarsest of `step`, `min` and `max`. */
    const precision = Math.max(
        decimalPlaces(step),
        min === null ? 0 : decimalPlaces(min),
        max === null ? 0 : decimalPlaces(max),
    );

    /** Clamps to `min`/`max` and rounds to `precision` in one pass. */
    function normalize(candidate: number): number {
        let next = Number.isFinite(candidate) ? candidate : FALLBACK_VALUE;

        if (min !== null) next = Math.max(min, next);
        if (max !== null) next = Math.min(max, next);

        return precision === 0 ? Math.round(next) : Number(next.toFixed(precision));
    }

    const [innerValue, setInnerValue] = useState(() => normalize(defaultValue));

    /** Text being typed; `null` whenever the field mirrors the value instead. */
    const [draft, setDraft] = useState<string | null>(null);

    const currentValue = value === undefined ? innerValue : value;

    // A controlled parent may hand over an out-of-range value; show it clamped
    // so the buttons and the field never disagree.
    const displayedValue = normalize(currentValue);

    /** Applies a requested value, reporting it only when it actually changes. */
    function commit(candidate: number): void {
        const nextValue = normalize(candidate);

        if (value === undefined) setInnerValue(nextValue);
        if (nextValue !== displayedValue) onChange?.(nextValue);
    }

    /** Reads the draft as a number, or `null` while it is empty/incomplete. */
    function readDraft(): number | null {
        if (draft === null) return null;

        const text = draft.trim().replace(",", ".");
        if (text === "" || text === "-" || text === "." || text === "-.") return null;

        const parsed = Number(text);
        return Number.isFinite(parsed) ? parsed : null;
    }

    /** Commits the draft on Enter/blur and drops it when it cannot be read. */
    function commitDraft(): void {
        if (draft === null) return;

        const parsed = readDraft();
        setDraft(null);
        if (parsed !== null) commit(parsed);
    }

    /** Steps from the typed number when there is one, otherwise from the value. */
    function stepBy(direction: "increase" | "decrease"): void {
        const base = readDraft() ?? displayedValue;

        setDraft(null);
        commit(direction === "increase" ? base + step : base - step);
    }

    // A step that would not move the value (a bound is reached) disables its
    // button, which also covers a negative step being blocked by `min`.
    const canDecrease = !disabled && normalize(displayedValue - step) !== displayedValue;
    const canIncrease = !disabled && normalize(displayedValue + step) !== displayedValue;

    function handleChange(event: React.ChangeEvent<HTMLInputElement>): void {
        const text = event.target.value;

        // Anything the pattern rejects is ignored, so the caret never jumps
        // because React rewrote the value mid-keystroke.
        if (DRAFT_PATTERN.test(text)) setDraft(text);
    }

    function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;

        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            stepBy(event.key === "ArrowUp" ? "increase" : "decrease");
            return;
        }

        if (event.key === "Enter") {
            commitDraft();
            return;
        }

        if (event.key === "Escape" && draft !== null) {
            event.preventDefault();
            setDraft(null);
        }
    }

    function handleBlur(event: React.FocusEvent<HTMLInputElement>): void {
        commitDraft();
        onBlur?.(event);
    }

    function handleFocus(event: React.FocusEvent<HTMLInputElement>): void {
        // Typing replaces the whole number, so start with everything selected.
        if (allowManual && !disabled) event.currentTarget.select();
        onFocus?.(event);
    }

    return (
        <div
            className={combinedClassName(
                "ave-number-input__container",
                `ave-number-input__size--${size}`,
                className,
            )}
            data-disabled={disabled || undefined}
        >
            <AveButton
                className={"ave-number-input__minus"}
                icon={<AveIcon name={"minus"} size={"small"} />}
                size={size}
                type={"button"}
                aria-label={"Decrease"}
                disabled={!canDecrease}
                onClick={() => stepBy("decrease")}
            />
            <input
                {...props}
                ref={ref}
                className={"ave-number-input"}
                type={"text"}
                inputMode={"decimal"}
                role={"spinbutton"}
                aria-valuenow={displayedValue}
                aria-valuemin={min ?? undefined}
                aria-valuemax={max ?? undefined}
                value={draft ?? String(displayedValue)}
                readOnly={!allowManual}
                disabled={disabled}
                onChange={handleChange}
                onKeyDown={handleKeyDown}
                onBlur={handleBlur}
                onFocus={handleFocus}
            />
            <AveButton
                className={"ave-number-input__plus"}
                icon={<AveIcon name={"plus"} size={"small"} />}
                size={size}
                type={"button"}
                aria-label={"Increase"}
                disabled={!canIncrease}
                onClick={() => stepBy("increase")}
            />
        </div>
    );
});

export default AveNumberInput;
