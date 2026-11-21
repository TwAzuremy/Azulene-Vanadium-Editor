import "./ave-keybind.scss";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { combinedClassName } from "@lib/dom/className.ts";
import { formatKeybind, MAX_KEYS, sortKeys, type KeybindKeys } from "@lib/keybind/keybind.ts";

/** Chord stored by {@link AveKeybind}; see {@link KeybindKeys} for the format. */
export type AveKeybindKeys = KeybindKeys;

/** Props of {@link AveKeybind}; native `<kbd>` attributes are forwarded. */
export type AveKeybindProps = {
    /**
     * Controlled chord. `null` means "no mapping" — distinct from `undefined`,
     * which leaves the control uncontrolled.
     */
    value?: AveKeybindKeys | null;

    /** Initial chord of an uncontrolled control. */
    defaultValue?: AveKeybindKeys | null;

    /** Called with the recorded chord, or `null` when the mapping is cleared. */
    onChange?: (value: AveKeybindKeys | null) => void;

    /** Blocks recording; the stored chord is still displayed. */
    disabled?: boolean;

    /** Extra class name, merged after `ave-keybind`. */
    className?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "onChange" | "defaultValue" | "className" | "children">;

/**
 * Shortcut recorder: click it and press the chord.
 *
 * While recording, the label is wrapped in brackets — `Ctrl + S` reads
 * `[ Ctrl + S ]` — and the root carries `data-recording="true"` so the
 * stylesheet can make the state more obvious later. Keys are captured on the
 * window in the capture phase and the event is stopped, so a recorded key never
 * fires the shortcut it is being bound to.
 *
 * The chord is saved as soon as every pressed key is released, or immediately
 * when {@link MAX_KEYS} keys are down. `Esc` clears the mapping instead of
 * recording it and leaves the field open for the next chord; a click outside
 * abandons an unfinished chord.
 *
 * @example
 * ```tsx
 * <AveKeybind defaultValue={["ControlLeft", "KeyS"]} onChange={save} />
 * ```
 */
function AveKeybind({
    value,
    defaultValue = null,
    onChange,
    disabled = false,
    className,
    onClick,
    onKeyDown,
    onBlur,
    ...props
}: AveKeybindProps) {
    const { t } = useTranslation();

    const [innerValue, setInnerValue] = useState<AveKeybindKeys | null>(defaultValue);
    const currentValue = value === undefined ? innerValue : value;

    const [recording, setRecording] = useState(false);
    const [pending, setPending] = useState<AveKeybindKeys>([]);

    const elementRef = useRef<HTMLElement | null>(null);

    /** The chord being recorded, kept outside the render cycle for the listeners. */
    const pendingRef = useRef<AveKeybindKeys>([]);

    /** Keys currently held down, so the save waits for the last release. */
    const pressedRef = useRef<Set<string>>(new Set());

    const commit = useCallback(
        (next: AveKeybindKeys | null): void => {
            if (value === undefined) setInnerValue(next);
            onChange?.(next);
        },
        [value, onChange],
    );

    const stopRecording = useCallback((): void => {
        pendingRef.current = [];
        pressedRef.current.clear();
        setPending([]);
        setRecording(false);
    }, []);

    useEffect(() => {
        if (!recording) return;

        function finish(next: AveKeybindKeys | null): void {
            stopRecording();
            commit(next);
        }

        function handleKeyDown(event: KeyboardEvent): void {
            event.preventDefault();
            event.stopPropagation();

            const code = event.code;

            if (code === "Escape") {
                // Clear the mapping but stay in the field: the next chord can be
                // typed right away, or the user can leave with a click outside.
                pendingRef.current = [];
                pressedRef.current.clear();
                setPending([]);
                commit(null);
                return;
            }

            if (event.repeat) return;

            pressedRef.current.add(code);

            if (pendingRef.current.includes(code)) return;

            const next = sortKeys([...pendingRef.current, code]);
            pendingRef.current = next;
            setPending(next);

            if (next.length >= MAX_KEYS) finish(next);
        }

        function handleKeyUp(event: KeyboardEvent): void {
            event.preventDefault();

            pressedRef.current.delete(event.code);

            if (pressedRef.current.size > 0) return;
            if (pendingRef.current.length === 0) return;

            finish(pendingRef.current);
        }

        window.addEventListener("keydown", handleKeyDown, true);
        window.addEventListener("keyup", handleKeyUp, true);

        return () => {
            window.removeEventListener("keydown", handleKeyDown, true);
            window.removeEventListener("keyup", handleKeyUp, true);
        };
    }, [recording, commit, stopRecording]);

    function startRecording(): void {
        if (disabled || recording) return;

        pendingRef.current = [];
        pressedRef.current.clear();
        setPending([]);
        setRecording(true);
        elementRef.current?.focus();
    }

    /** Text of the stored chord; also the label shown before the first keystroke. */
    const storedText =
        currentValue !== null && currentValue.length > 0
            ? formatKeybind(currentValue, t)
            : t("ave.keybind.unspecified");

    // Entering the field wraps what is already bound, so `Ctrl + S` reads
    // `[ Ctrl + S ]` right away; the first keystroke starts a fresh chord, so
    // the previous combination is never silently extended.
    const text = recording
        ? `[ ${pending.length > 0 ? formatKeybind(pending, t) : storedText} ]`
        : storedText;

    return (
        <kbd
            {...props}
            ref={elementRef}
            className={combinedClassName("ave-keybind", className)}
            data-recording={recording || undefined}
            data-disabled={disabled || undefined}
            data-empty={!(currentValue !== null && currentValue.length > 0) || undefined}
            role={"button"}
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled || undefined}
            onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented) return;
                startRecording();
            }}
            onKeyDown={(event) => {
                onKeyDown?.(event);
                if (event.defaultPrevented) return;
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                startRecording();
            }}
            onBlur={(event) => {
                onBlur?.(event);
                // Leaving the control abandons an unfinished chord instead of
                // saving it: a half-pressed combination is not a mapping.
                if (recording) stopRecording();
            }}
        >
            <i className={"ave-keybind__key"} aria-live={"polite"}>
                {text}
            </i>
        </kbd>
    );
}

export default AveKeybind;
