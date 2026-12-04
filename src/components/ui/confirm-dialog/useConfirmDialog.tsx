import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import AveConfirmDialog from "./AveConfirmDialog.tsx";
import type { AveConfirmDialogOptions } from "./AveConfirmDialog.tsx";

/** One open request plus the resolver its caller is awaiting. */
type PendingConfirm = {
    options: AveConfirmDialogOptions;
    resolve: (confirmed: boolean) => void;
};

/**
 * Opens {@link AveConfirmDialog} as its own overlay instead of on the global
 * dialog host.
 *
 * {@link confirmDialog} hands its card to a single-instance store, so calling it
 * from inside another dialog (the settings page) replaces that dialog instead of
 * stacking over it. This hook keeps the confirmation in the caller's own tree and
 * renders {@link AveConfirmDialog} in overlay mode: `element` draws a mask over
 * the whole window (it is portalled to `document.body`), and the dialog
 * underneath stays open and visible.
 *
 * `element` must be rendered somewhere in the component's JSX; `confirm`
 * resolves to whether the confirm button was pressed, exactly like
 * {@link confirmDialog}. Only one confirmation can be open at a time: a second
 * `confirm` call supersedes the first with `false`.
 *
 * @example
 * ```tsx
 * const { confirm, element } = useConfirmDialog();
 *
 * async function remove() {
 *     if (!(await confirm({ title, content }))) return;
 *     await doRemove();
 * }
 *
 * return (
 *     <div>
 *         <button onClick={() => void remove()}>Remove</button>
 *         {element}
 *     </div>
 * );
 * ```
 */
export function useConfirmDialog(): {
    confirm: (options: AveConfirmDialogOptions) => Promise<boolean>;
    element: ReactNode;
} {
    const [pending, setPending] = useState<PendingConfirm | null>(null);

    // The resolver has to outlive re-renders and be read *at settle time*: a
    // click handler closing over `pending` from a previous render would settle a
    // stale request after a newer confirmation replaced it.
    const pendingRef = useRef<PendingConfirm | null>(null);

    const settle = useCallback((confirmed: boolean) => {
        const current = pendingRef.current;
        if (current === null) return;

        pendingRef.current = null;
        setPending(null);
        current.resolve(confirmed);
    }, []);

    const confirm = useCallback((options: AveConfirmDialogOptions) => {
        return new Promise<boolean>((resolve) => {
            // Single instance, like the dialog store: a second confirmation
            // retires the first as "not confirmed" so its caller cannot hang.
            pendingRef.current?.resolve(false);

            const next: PendingConfirm = { options, resolve };
            pendingRef.current = next;
            setPending(next);
        });
    }, []);

    // The page hosting this hook is usually a dialog itself (the settings card),
    // so it can be dismissed from underneath — a mask click on the host, Escape
    // on another page. Unmounting must settle the awaiting caller, otherwise a
    // `resetAll()`-style continuation would never run.
    useEffect(
        () => () => {
            pendingRef.current?.resolve(false);
            pendingRef.current = null;
        },
        [],
    );

    const element =
        pending === null ? null : (
            <AveConfirmDialog {...pending.options} overlay={true} onResult={settle} />
        );

    return { confirm, element };
}
