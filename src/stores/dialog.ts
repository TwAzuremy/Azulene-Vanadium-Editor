import { ReactNode } from "react";
import { create } from "zustand/react";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";

/**
 * Global, single-instance modal dialog state, backed by Zustand.
 *
 * `showModal(opts)` returns a promise resolved by a later `close(result)`. Only
 * one dialog can be visible: a new `showModal` first resolves the previous
 * promise with `undefined`, so no caller hangs.
 *
 * A monotonically increasing {@link seq} stamps each open. `close` captures the
 * id at call time and runs its deferred cleanup only if that id is still
 * current, so a close racing a later `showModal` cannot wipe the newer dialog.
 *
 * `close` flips `show` to `false` and resolves immediately, then schedules a
 * **300 ms** cleanup that nulls `content` / `_resolve` — the delay matches the
 * exit transition in the dialog's SCSS and must move with it. `content` is kept
 * through the animation so the dialog does not blank out.
 *
 * React code reads {@link useDialogStore}; everything else uses {@link dialog}.
 */

/**
 * Function form of {@link DialogOptions.content}, invoked at render time with a
 * `close` helper so a form or confirm dialog can resolve the promise without
 * threading the store through props.
 */
export type DialogRender = (api: { close: (v?: unknown) => void }) => ReactNode;

/**
 * Input to {@link DialogState.showModal}.
 *
 * `maskClosable` defaults to `true` (applied by `showModal`); pass `false` for
 * confirmations that must be dismissed explicitly. `escapeClosable` defaults to
 * `true` as well and controls the Escape key independently.
 */
export type DialogOptions = {
    content: ReactNode | DialogRender;
    maskClosable?: boolean;
    escapeClosable?: boolean;
};

/**
 * Store state and actions. Not exported: use {@link useDialogStore} or
 * {@link dialog}.
 */
type DialogState = {
    /** Generation stamp, bumped by every `showModal`; `0` before the first open. */
    id: number;

    /** Whether the dialog should be visible; drives the enter/exit transitions. */
    show: boolean;

    /**
     * Content kept through the exit transition (cleared 300 ms after `close`)
     * so the dialog can animate out without blanking. A {@link DialogRender} is
     * stored unresolved and invoked by the renderer with a `close` helper.
     */
    content: ReactNode | DialogRender | null;

    /** Read by the dialog component when wiring its mask handler; `true` by default. */
    maskClosable: boolean;

    /**
     * Whether Escape closes the dialog; `true` by default. The confirmation
     * dialog disables it together with the mask for destructive prompts that
     * must be answered with an explicit button.
     */
    escapeClosable: boolean;

    /**
     * Resolver for the open `showModal` promise. Lives in state because `close`
     * must read the *current* generation's resolver, and overwriting it is what
     * makes the single-instance handoff work.
     */
    _resolve?: (v: unknown) => void;

    /**
     * Opens the dialog and resolves when it is closed. Dismissal and
     * supersession both settle the promise with `undefined`, so the result is
     * optional whatever `T` says.
     */
    showModal: <T = void>(opts: DialogOptions) => Promise<T | undefined>;

    /**
     * Closes the current dialog and resolves its promise with `result`.
     *
     * Safe to call twice: `_resolve` is still set until the 300 ms cleanup runs,
     * but resolving an already-settled promise is a no-op, so the second call
     * changes nothing. The id check in the deferred cleanup also skips wiping
     * state when a newer `showModal` has taken over.
     */
    close: (result?: unknown) => void;
};

/** Monotonic counter stamping each `showModal`; the `close` id check compares against it. */
let seq = 0;

/** Pending post-`close` cleanup; cleared when a later `close` supersedes it. */
let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Zustand hook for the dialog store. Mount exactly **one** renderer reading
 * from it; prefer the {@link dialog} facade outside React.
 */
export const useDialogStore = create<DialogState>((set, get) => ({
    id: 0,
    show: false,
    content: null,
    maskClosable: true,
    escapeClosable: true,
    _resolve: void 0,

    showModal: <T>(opts: DialogOptions) => {
        // Previous dialog was never closed: resolve its promise with `undefined`
        // so it does not hang.
        get()._resolve?.(void 0);

        const id = ++seq;
        return new Promise<T | undefined>((resolve) => {
            set({
                id,
                show: true,
                content: opts.content,
                maskClosable: opts.maskClosable ?? true,
                escapeClosable: opts.escapeClosable ?? true,
                _resolve: resolve as (v: unknown) => void,
            });
        });
    },

    close: (result) => {
        // Read before `set`: afterward the style is dirty and getComputedStyle
        // would force a reflow on the very frame the exit transition starts.
        const exitMs = stringToMilliseconds(getCssVar("--duration-base")) ?? 300;

        const { id, _resolve } = get();
        set({ show: false });
        _resolve?.(result);

        // A repeat `close` would otherwise queue a second timer doing the same
        // id-checked cleanup; drop the stale one first.
        if (cleanupTimer !== null) clearTimeout(cleanupTimer);

        cleanupTimer = setTimeout(() => {
            cleanupTimer = null;
            const s = get();
            if (s.id === id && !s.show) {
                set({ content: null, _resolve: void 0 });
            }
        }, exitMs);
    },
}));

/**
 * Non-React facade over {@link useDialogStore}: every method is just
 * `getState()`, so there is no subscription and no re-render.
 */
export const dialog = {
    /** Shorthand for `useDialogStore.getState().showModal(opts)`. */
    showModal: <T = void>(opts: DialogOptions) => useDialogStore.getState().showModal<T>(opts),

    /** Shorthand for `useDialogStore.getState().close(v)`. */
    close: (v?: unknown) => useDialogStore.getState().close(v),
};
