import { useCallback, useEffect, useInsertionEffect, useRef } from "react";

/**
 * Any function type. Using `never[]` instead of `any[]` preserves
 * `Parameters`/`ReturnType` inference without triggering `no-explicit-any`.
 */
type AnyFn = (...args: never[]) => unknown;
type Timer = ReturnType<typeof setTimeout>;

/**
 * Monotonic clock. Only intervals matter here, so `performance.now()`
 * is used to be immune to wall-clock adjustments.
 */
const now = () => performance.now();

export interface ThrottleOptions {
    /** Interval in milliseconds. Defaults to 0 (degrades to direct invocation). */
    wait?: number;
    /** Invoke immediately at the start of the window. Defaults to true. */
    leading?: boolean;
    /** Invoke once more at the end of the window. Defaults to true. */
    trailing?: boolean;
}

export interface ThrottledFn<T extends AnyFn> {
    /**
     * Submit one call. Returns `void`: calls within a window are merged
     * into a trailing invocation, so no immediate result is available.
     */
    run: (...args: Parameters<T>) => void;
    /** Drop any pending trailing call. */
    cancel: () => void;
    /**
     * Immediately invoke the pending trailing call (if any) and return the
     * last result.
     */
    flush: () => ReturnType<T> | undefined;
}

interface TimerState<T extends AnyFn> {
    timer: Timer | null;
    args: Parameters<T> | null;
    lastInvoke: number;
    result: ReturnType<T> | undefined;
}

/**
 * Throttle hook: ensures `fn` runs at most once per `wait` ms.
 *
 * @example
 * const throttle = useThrottleFn((e: Event) => handle(e), { wait: 200 });
 * useEffect(() => {
 *     const listener = (e: Event) => throttle.run(e);
 *     window.addEventListener("scroll", listener);
 *     return () => {
 *         window.removeEventListener("scroll", listener);
 *         throttle.cancel();
 *     };
 * }, [throttle]);
 */
export function useThrottleFn<T extends AnyFn>(
    fn: T,
    options: ThrottleOptions = {},
): ThrottledFn<T> {
    const fnRef = useRef(fn);
    const optionsRef = useRef(options);

    // Write refs during the commit phase: writing during render would expose
    // a discarded render's closure to the callbacks too early.
    useInsertionEffect(() => {
        fnRef.current = fn;
        optionsRef.current = options;
    });

    const s = useRef<TimerState<T>>({
        timer: null,
        args: null,
        // -Infinity = never invoked, guaranteeing the first call opens a new window.
        lastInvoke: -Infinity,
        result: void 0,
    }).current;

    /** Invoke the pending args (if any) and return the last result. */
    const invoke = useCallback(
        (at = now()) => {
            const args = s.args;
            s.args = null;
            s.lastInvoke = at;
            // `T` is constrained by `AnyFn`, so the call result widens to
            // `unknown`; recover the type from the same `T`.
            if (args) s.result = fnRef.current(...args) as ReturnType<T>;
            return s.result;
        },
        [s],
    );

    /** Clear the timer without touching the args. */
    const stop = useCallback(() => {
        if (s.timer !== null) {
            clearTimeout(s.timer);
            s.timer = null;
        }
    }, [s]);

    /** The single timer exit point: only schedules a trailing call at window end. */
    const arm = useCallback(
        (delay: number) => {
            stop();
            s.timer = setTimeout(
                () => {
                    s.timer = null;
                    if (optionsRef.current.trailing ?? true) invoke();
                },
                Math.max(delay, 0),
            );
        },
        [invoke, s, stop],
    );

    const run = useCallback(
        (...args: Parameters<T>) => {
            const { wait = 0, leading = true, trailing = true } = optionsRef.current;
            s.args = args;

            // wait <= 0 degrades to a direct invocation.
            if (wait <= 0) {
                stop();
                invoke();
                return;
            }

            const at = now();
            const remaining = wait - (at - s.lastInvoke);

            if (remaining <= 0) {
                // Window has elapsed: open a new window.
                stop();
                if (leading) {
                    invoke(at);
                    return;
                }
                // Non-leading: occupy this window and let it end with a
                // trailing call.
                s.lastInvoke = at;
                arm(wait);
                return;
            }

            // Inside the window: schedule at most one trailing call per window,
            // with `args` always holding the latest call.
            if (trailing && s.timer === null) arm(remaining);
        },
        [arm, invoke, s, stop],
    );

    const cancel = useCallback(() => {
        stop();
        s.args = null;
        // Unlike debounce, `lastInvoke` must be reset here; otherwise the first
        // call after cancel would be treated as "inside the window" and
        // leading would be ineffective.
        s.lastInvoke = -Infinity;
    }, [s, stop]);

    const flush = useCallback(() => {
        // No pending timer = no trailing call to fire; return early. Do NOT
        // touch `lastInvoke` here — an empty flush would otherwise advance the
        // window and push the next call further out.
        if (s.timer === null) return s.result;
        stop();
        if (!(optionsRef.current.trailing ?? true)) {
            s.args = null;
            return s.result;
        }
        return invoke();
    }, [invoke, s, stop]);

    // Discard pending trailing calls on unmount.
    useEffect(() => cancel, [cancel]);

    return { run, cancel, flush };
}
