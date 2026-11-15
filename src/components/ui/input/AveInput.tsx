import "./ave-input.scss";
import { combinedClassName } from "@lib/dom/className.ts";
import { ComponentSize } from "@/types/components/component.type";
import { forwardRef, useCallback, useRef } from "react";
import type {
    CompositionEvent,
    FocusEvent,
    InputEvent,
    InputHTMLAttributes,
    KeyboardEvent,
    MouseEvent,
    ReactElement,
} from "react";
import AveButton from "../button/AveButton";
import AveIcon from "../icon/AveIcon";
import { useDebounceFn } from "@/hooks/useDebounceFn";

/**
 * Full set of native `input` attributes.
 * Reusing the built-in event types avoids deprecation warnings around `FormEvent` etc.
 */
type NativeInputProps = InputHTMLAttributes<HTMLInputElement>;

/** Handler signature for the native `onInput` event. */
type InputHandler = NonNullable<NativeInputProps["onInput"]>;

/** Default debounce delay for `onInput`, in milliseconds. */
const DEFAULT_DEBOUNCE_WAIT = 200;

/**
 * Props for {@link AveInput}.
 *
 * Extends the native `<input>` attributes (excluding `size`, `onInput`, and `onChange`,
 * which are redefined with richer semantics) and adds component-specific options.
 */
type AveInputProps = {
    /** Visual size of the input and its clear button. Defaults to `"medium"`. */
    size?: ComponentSize;
    /** Placeholder text shown when the input is empty. */
    placeholder: string;
    /** Optional leading icon element rendered before the input. */
    icon?: ReactElement;
    /** Whether to render the trailing clear button. Defaults to `true`. */
    allowClear?: boolean;
    /** Callback invoked after the clear button wipes the input value. */
    onClear?: () => void;
    /**
     * Debounce delay for `onInput`, in milliseconds.
     * Defaults to `200`. Pass `0` to fall back to a single macrotask delay.
     */
    debounceWait?: number;
    /**
     * Invoked when the Enter key is pressed.
     * Called after the consumer's `onKeyDown`; skipped if that handler
     * already called `preventDefault()` (e.g. to block a form submit).
     */
    onEnter?: (e: KeyboardEvent<HTMLInputElement>) => void;
    /**
     * Invoked on every (debounced) input.
     * Composing input during an active IME session is ignored.
     */
    onInput?: NativeInputProps["onInput"];
    /**
     * Native `onChange` handler. Passed through as-is and not debounced.
     */
    onChange?: NativeInputProps["onChange"];
} & Omit<NativeInputProps, "size" | "onInput" | "onChange">;

/**
 * A text input component with optional leading icon, clear button,
 * debounced input handling, and IME (composition) support.
 *
 * Features:
 * - Debounces `onInput` to reduce render churn (`debounceWait`, default 200ms).
 * - Skips `onInput` while an IME composition session is active.
 * - Flushes any pending `onInput` on Enter or blur.
 * - Optional clear button that resets the value and refocuses the input.
 * - Forwards its ref to the underlying `<input>` element.
 *
 * @example
 * ```tsx
 * <AveInput
 *   placeholder="Search…"
 *   onInput={(e) => console.log(e.currentTarget.value)}
 *   onEnter={() => submit()}
 * />
 * ```
 */
const AveInput = forwardRef<HTMLInputElement, AveInputProps>(
    (
        {
            size = "medium",
            icon,
            className,
            placeholder,
            allowClear = true,
            debounceWait = DEFAULT_DEBOUNCE_WAIT,
            onEnter,
            onInput,
            onChange,
            onKeyDown,
            onBlur,
            onCompositionStart,
            onCompositionEnd,
            onClear,
            ...props
        },
        ref,
    ) => {
        /** Internal ref; the clear button needs direct access to the DOM node. */
        const innerRef = useRef<HTMLInputElement | null>(null);

        /** True while an IME composition session is active (pinyin not yet committed). */
        const composingRef = useRef(false);

        /**
         * Merges the internal ref with the forwarded ref so that both receive
         * the underlying `<input>` instance.
         */
        const setMergedRef = useCallback(
            (node: HTMLInputElement | null) => {
                innerRef.current = node;
                if (typeof ref === "function") ref(node);
                else if (ref) (ref as { current: HTMLInputElement | null }).current = node;
            },
            [ref],
        );

        /**
         * Debounced input runner. `run` and `flush` are stable references,
         * so they can be attached directly to DOM handlers.
         *
         * The wrapped callback runs after the event handler returns, by which
         * point React has nulled out `currentTarget`. We patch it back from
         * `target` so consumers can safely read `e.currentTarget.value`.
         */
        const { run: runInput, flush: flushInput } = useDebounceFn<InputHandler>(
            (e: InputEvent<HTMLInputElement>) => {
                if (e.currentTarget == null) {
                    Object.defineProperty(e, "currentTarget", {
                        value: e.target,
                        configurable: true,
                    });
                }
                onInput?.(e);
            },
            { wait: debounceWait },
        );

        /**
         * Input handler that drops events emitted during IME composition.
         * Checks both the local ref and `nativeEvent.isComposing` as a fallback
         * in case ref timing and browser event dispatch diverge.
         */
        const handleInput = (e: InputEvent<HTMLInputElement>) => {
            if (composingRef.current || e.nativeEvent.isComposing) return;
            runInput(e);
        };

        /** Marks the start of an IME composition session. */
        const handleCompositionStart = (e: CompositionEvent<HTMLInputElement>) => {
            composingRef.current = true;
            onCompositionStart?.(e);
        };

        /**
         * Ends the IME composition session.
         * Legacy Firefox does not emit a follow-up `input` event after
         * `compositionend`, so we dispatch one manually; the debounce coalesces
         * this with the browser-emitted event in Chrome/Safari.
         */
        const handleCompositionEnd = (e: CompositionEvent<HTMLInputElement>) => {
            composingRef.current = false;
            onCompositionEnd?.(e);

            innerRef.current?.dispatchEvent(new Event("input", { bubbles: true }));
        };

        /**
         * Keydown handler: forwards to the consumer first, then on Enter flushes
         * any pending `onInput` and calls `onEnter` (unless already prevented).
         */
        const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
            onKeyDown?.(e);

            if (e.key === "Enter") {
                flushInput();
                if (!e.defaultPrevented) onEnter?.(e);
            }
        };

        /** On blur, flush pending `onInput` so no keystroke is lost, then notify consumer. */
        const handleBlur = (e: FocusEvent<HTMLInputElement>) => {
            flushInput();
            onBlur?.(e);
        };

        /**
         * Clears the input using the native value setter (bypassing React's
         * controlled-value interception), dispatches an `input` event so React
         * picks up the change, flushes `onInput` immediately, then refocuses.
         */
        const handleClear = (e: MouseEvent<HTMLButtonElement>) => {
            e.preventDefault();
            // Avoid re-focusing the input when wrapped in a <label>.
            e.stopPropagation();

            const el = innerRef.current;
            if (!el) return;

            const setter = Object.getOwnPropertyDescriptor(
                window.HTMLInputElement.prototype,
                "value",
            )?.set;

            setter?.call(el, "");

            el.dispatchEvent(new Event("input", { bubbles: true }));

            // Clearing is explicit; deliver `onInput` right away instead of waiting 200ms.
            flushInput();

            el.focus();
            onClear?.();
        };

        return (
            <label
                className={combinedClassName(
                    "ave-input__container",
                    `ave-input__size--${size}`,
                    className,
                )}
            >
                {icon}
                <input
                    type="text"
                    {...props}
                    ref={setMergedRef}
                    className="ave-input"
                    placeholder={placeholder}
                    onInput={handleInput}
                    onChange={onChange}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                    onCompositionStart={handleCompositionStart}
                    onCompositionEnd={handleCompositionEnd}
                />
                {allowClear ? (
                    <AveButton
                        className={"ave-input__clear"}
                        icon={<AveIcon name={"close"} size={"small"} />}
                        size={size}
                        onClick={handleClear}
                    />
                ) : null}
            </label>
        );
    },
);

export default AveInput;
