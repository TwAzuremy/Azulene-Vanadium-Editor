import { ReactNode } from "react";
import { create } from "zustand/react";

/**
 * Global, single-instance modal dialog state, backed by Zustand.
 *
 * Exposes an imperative `showModal(opts)` API that returns a `Promise`
 * resolved by a later `close(result)`. Only one dialog can be visible at a
 * time: calling `showModal` again first resolves the previous promise with
 * `undefined` (so it never hangs) before showing the new content.
 *
 * The store lives at module scope, so the same dialog instance is shared by
 * every caller in the app. Components read state through
 * {@link useDialogStore}; non-React code (axios interceptors, route guards,
 * event buses, plain modules) should call {@link dialog} instead of reaching
 * for `useDialogStore.getState()` directly.
 *
 * ## Shapes
 *
 * - {@link DialogRender} — function form of `content`, invoked at render time
 *   with a `close` helper.
 * - {@link DialogOptions} — the input to `showModal`.
 * - {@link DialogState} — the store state and actions (internal).
 * - {@link useDialogStore} — the Zustand hook.
 * - {@link dialog} — non-React imperative facade.
 *
 * ## Single-instance semantics
 *
 * There is exactly one dialog slot. `showModal` overwrites it:
 *
 * - any pending `_resolve` from a previous, still-open dialog is invoked with
 *   `undefined` immediately, so the old caller's `await` settles instead of
 *   hanging forever;
 * - a monotonically increasing {@link seq} stamps each open. `close` captures
 *   the id at call time and only performs its deferred cleanup if that id is
 *   still current, so a close racing a subsequent `showModal` cannot clear
 *   the newer dialog's content.
 *
 * ## Close and cleanup
 *
 * `close(result)` does two things, in order:
 *
 * 1. flips `show` to `false` (the renderer starts its exit transition) and
 *    resolves the current promise with `result`;
 * 2. schedules a **300 ms** delayed cleanup that nulls `content` /
 *    `_resolve`, guarded by the id check above.
 *
 * The delay is matched to the exit transition duration in the dialog's SCSS;
 * if that transition is retimed, this constant must move with it. `content`
 * is intentionally kept around for the exit animation so the dialog does not
 * blank out while sliding away. Resolving **before** the timeout (rather than
 * inside it) means callers receive their result as soon as the user commits,
 * not 300 ms later.
 */

/**
 * Function form of {@link DialogOptions.content}.
 *
 * Receives a `close` callback so content that needs to commit a value (e.g. a
 * form or confirm dialog) can resolve the `showModal` promise without
 * threading the store through props. Invoked at render time, not at
 * `showModal` time.
 *
 * @param api.close - Resolves the originating `showModal` promise with the
 *   given value (or `undefined`) and starts the exit transition.
 */
export type DialogRender = (api: { close: (v?: unknown) => void }) => ReactNode;

/**
 * Input to {@link DialogState.showModal}.
 *
 * @property content - The dialog body. Pass a `ReactNode` for static content,
 *   or a {@link DialogRender} when the content needs the `close` callback.
 * @property maskClosable - Whether clicking the mask closes the dialog.
 *   Defaults to `true` (applied by `showModal`); pass `false` for
 *   confirmations that must be dismissed explicitly.
 */
export type DialogOptions = {
    content: ReactNode | DialogRender;
    maskClosable?: boolean;
};

/**
 * Store state and actions.
 *
 * Not exported: the only supported entry points are {@link useDialogStore}
 * and {@link dialog}. Fields are documented here because they indirectly
 * shape what `showModal` callers can rely on.
 */
type DialogState = {
    /**
     * Generation stamp of the current dialog, bumped by every `showModal`.
     *
     * Used by `close`'s deferred cleanup: a close that lands after a newer
     * `showModal` sees a different id and skips clearing, protecting the
     * newer dialog's content. `0` before the first open.
     */
    id: number;

    /**
     * Whether the dialog should be visible.
     *
     * Flipped to `true` on `showModal` and back to `false` on `close`. Drives
     * the enter/exit transitions; {@link DialogState.content} outlives it by
     * the exit duration, so "not visible" does not imply "content cleared".
     */
    show: boolean;

    /**
     * The currently-shown content, or `null` between dialogs.
     *
     * Kept for the full exit transition (cleared 300 ms after `close`) so the
     * dialog can animate out without blanking. A {@link DialogRender} is
     * stored unresolved and invoked by the renderer on every render, which is
     * what lets it close over the latest props.
     */
    content: ReactNode | DialogRender | null;

    /**
     * Whether the renderer should close on mask click. Defaults to `true`.
     *
     * The store does not act on this itself — it is exposed for the dialog
     * component to read when wiring its mask handler.
     */
    maskClosable: boolean;

    /**
     * Resolver for the currently-open `showModal` promise, or `undefined`
     * between dialogs.
     *
     * Held in state rather than a module variable because `close` needs to
     * read the resolver of the *current* generation, and because overwriting
     * it on `showModal` is what makes the single-instance handoff work.
     * Cleared during `close`'s deferred cleanup, so a stale resolver never
     * lingers past the 300 ms exit window.
     */
    _resolve?: (v: unknown) => void;

    /**
     * Opens the dialog with `opts` and returns a promise that resolves when
     * it is closed.
     *
     * If a dialog is already open, its pending promise is first resolved with
     * `undefined` (see the "Single-instance semantics" module docs) — callers
     * of the previous `showModal` will not hang.
     *
     * @typeParam T - The type of the value the caller closes with. `void` by
     *   default.
     * @returns A promise resolved by the matching `close`. Resolves with
     *   `undefined` when a later `showModal` supersedes this one before it is
     *   closed.
     */
    showModal: <T = void>(opts: DialogOptions) => Promise<T>;

    /**
     * Closes the current dialog and resolves its `showModal` promise with
     * `result`.
     *
     * Safe to call more than once: later calls find `_resolve` already
     * consumed. The `content` / `_resolve` cleanup is skipped by the id check
     * when a newer `showModal` has already taken over.
     *
     * @param result - Forwarded to the `showModal` promise. Use `undefined`
     *   to signal dismissal without a value (mask click, Esc, etc.).
     */
    close: (result?: unknown) => void;
};

/**
 * Monotonic counter used to stamp each `showModal` call.
 *
 * Guards the deferred cleanup in `close` against a subsequent `showModal`
 * having already replaced the state: `close` only clears `content` /
 * `_resolve` if the captured id is still the current one, so a close that
 * lands during the 300 ms window of a newer dialog cannot wipe its content.
 *
 * Kept at **module scope** rather than in store state on purpose — it is a
 * coordination primitive, not renderable state.
 */
let seq = 0;

/**
 * Zustand hook for the dialog store.
 *
 * Mount exactly **one** dialog renderer reading from this store; mounting
 * several would show the same state multiple times. Prefer the
 * {@link dialog} facade over `useDialogStore.getState()` in non-React code.
 *
 * @example
 * ```tsx
 * // Inside the single mounted dialog renderer:
 * const content = useDialogStore((s) => s.content);
 * const show = useDialogStore((s) => s.show);
 * const close = useDialogStore((s) => s.close);
 * ```
 *
 * @example
 * ```tsx
 * // Opening from a React event handler — no subscription needed:
 * const ok = await useDialogStore.getState().showModal<boolean>({
 *     content: ({ close }) => (
 *         <Confirm onYes={() => close(true)} onNo={() => close(false)} />
 *     ),
 * });
 * ```
 */
export const useDialogStore =
    create<DialogState>((set, get) => ({
        id: 0,
        show: false,
        content: null,
        maskClosable: true,
        _resolve: undefined,

        showModal: <T, >(opts: DialogOptions) => {
            // Last time we didn't close it,
            // so showModal → use undefined to end the old Promise and avoid it hanging
            get()._resolve?.(undefined);

            const id = ++seq;
            return new Promise<T>((resolve) => {
                set({
                    id,
                    show: true,
                    content: opts.content,
                    maskClosable: opts.maskClosable ?? true,
                    _resolve: resolve as (v: unknown) => void,
                });
            });
        },

        close: (result) => {
            const { id, _resolve } = get();
            set({ show: false });
            _resolve?.(result);

            // Delayed cleanup: wait until the exit transition ends,
            // and check the ID to prevent accidental clearing after the next showModal overrides it
            setTimeout(() => {
                const s = get();
                if (s.id === id && !s.show) {
                    set({ content: null, _resolve: undefined });
                }
            }, 300); // Keep it consistent with the exit transition duration in scss
        },
    }));

/**
 * Non-React facade over {@link useDialogStore}.
 *
 * Use from contexts without React: axios interceptors, router guards, event
 * buses, plain modules. Every method is just `getState()` — no subscription,
 * no re-render. Inside components, prefer the hook so the renderer updates.
 *
 * @example
 * ```ts
 * // Axios interceptor asking the user whether to retry:
 * const retry = await dialog.showModal<boolean>({
 *     content: ({ close }) => <AskRetry onChoose={close} />,
 *     maskClosable: false,
 * });
 * ```
 */
export const dialog = {
    /**
     * Shorthand for `useDialogStore.getState().showModal(opts)`. See
     * {@link DialogState.showModal} for the full contract.
     */
    showModal: <T = void, >(opts: DialogOptions) => useDialogStore.getState().showModal<T>(opts),

    /**
     * Shorthand for `useDialogStore.getState().close(v)`. See
     * {@link DialogState.close} for the full contract.
     */
    close: (v?: unknown) => useDialogStore.getState().close(v),
};