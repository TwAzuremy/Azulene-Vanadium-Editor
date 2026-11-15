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

export interface DebounceOptions {
    /** Delay in milliseconds. Defaults to 0. */
    wait?: number;
    /** Invoke immediately at the start of the window. Defaults to false. */
    leading?: boolean;
    /** Invoke the last call at the end of the window. Defaults to true. */
    trailing?: boolean;
    /**
     * Maximum interval (ms) since the last actual invocation before one is
     * forced, regardless of pending calls. Defaults to unlimited.
     *
     * Semantics match lodash: the timer starts from "last invocation", not
     * "last call". Thus `maxWait < wait` behaves as "force at most every maxWait".
     */
    maxWait?: number;
}

export interface DebouncedFn<T extends AnyFn> {
    /**
     * Submit one call. Returns `void`: debounce cannot produce a result for
     * this call. Use `flush()` to obtain the latest result.
     */
    run: (...args: Parameters<T>) => void;
    /** Drop any pending call. */
    cancel: () => void;
    /**
     * Immediately invoke the pending call (if any) and return the last result.
     */
    flush: () => ReturnType<T> | undefined;
}

/**
 * All timer state lives in a single object to avoid five refs plus a long
 * dependency list on every `useCallback`.
 */
interface TimerState<T extends AnyFn> {
    timer: Timer | null;
    args: Parameters<T> | null;
    lastCall: number;
    lastInvoke: number;
    result: ReturnType<T> | undefined;
}

/**
 * Debounce hook: invokes the last call `wait` ms after calls stop.
 *
 * Each `run` pushes the timer back by the full `wait`, so when the timer
 * fires there is exactly one case — "time to invoke" — and there is no need
 * for lodash-style self-correcting state based on `sinceCall` / `sinceInvoke`.
 * `maxWait` is checked at the entry of `run` (so it is re-evaluated on every
 * `run` while calls keep arriving).
 *
 * @example
 * const { run } = useDebounceFn((value: string) => search(value), { wait: 500 });
 * <input onChange={(e) => run(e.target.value)} />
 */
export function useDebounceFn<T extends AnyFn>(
    fn: T,
    options: DebounceOptions = {},
): DebouncedFn<T> {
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
        lastCall: -Infinity, // -Infinity = never called
        lastInvoke: -Infinity, // -Infinity = never invoked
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

    /** The single timer exit point. */
    const arm = useCallback(
        (delay: number) => {
            stop();
            s.timer = setTimeout(
                () => {
                    s.timer = null;
                    if (optionsRef.current.trailing ?? true) invoke();
                    else s.args = null; // discard, so flush() doesn't see stale args
                },
                Math.max(delay, 0),
            );
        },
        [invoke, s, stop],
    );

    const run = useCallback(
        (...args: Parameters<T>) => {
            const { wait = 0, leading, maxWait } = optionsRef.current;
            s.args = args;
            s.lastCall = now();

            if (s.timer === null) {
                // Idle: open a new window, and start maxWait counting from
                // this call (lodash's leadingEdge).
                if (leading) invoke(s.lastCall);
                else s.lastInvoke = s.lastCall;
            } else if (maxWait !== void 0 && s.lastCall - s.lastInvoke >= maxWait) {
                // maxWait reached: invoke immediately, then reopen the window.
                invoke(s.lastCall);
            }

            // Standard debounce: push the window back by the full `wait` on
            // every call.
            arm(wait);
        },
        [arm, invoke, s],
    );

    const cancel = useCallback(() => {
        stop();
        s.args = null;
    }, [s, stop]);

    const flush = useCallback(() => {
        // No pending timer = no pending call; return the previous result.
        if (s.timer === null) return s.result;
        stop();
        if (!(optionsRef.current.trailing ?? true)) {
            s.args = null;
            return s.result;
        }
        return invoke();
    }, [invoke, s, stop]);

    // Discard pending calls on unmount. If you need a final flush on unmount,
    // switch this to `flush` behind a flag.
    useEffect(() => cancel, [cancel]);

    return { run, cancel, flush };
}
