import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";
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

    /**
     * `true` while the card is playing its exit. The element stays mounted for
     * one `--duration-base` (the same window the dialog store uses) so the mask
     * and the card can fade instead of disappearing in one frame; the awaiting
     * caller is resolved immediately, because the decision is already made.
     */
    const [closing, setClosing] = useState(false);

    // The resolver has to outlive re-renders and be read *at settle time*: a
    // click handler closing over `pending` from a previous render would settle a
    // stale request after a newer confirmation replaced it.
    const pendingRef = useRef<PendingConfirm | null>(null);

    const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const settle = useCallback((confirmed: boolean) => {
        const current = pendingRef.current;
        if (current === null) return;

        pendingRef.current = null;
        current.resolve(confirmed);

        const exitMs = stringToMilliseconds(getCssVar("--duration-base")) ?? 300;

        setClosing(true);
        if (exitTimer.current !== null) clearTimeout(exitTimer.current);
        exitTimer.current = setTimeout(() => {
            exitTimer.current = null;
            setPending(null);
            setClosing(false);
        }, exitMs);
    }, []);

    const confirm = useCallback((options: AveConfirmDialogOptions) => {
        return new Promise<boolean>((resolve) => {
            // A new request during the exit takes the element over instead of
            // waiting for the old timer: the card re-enters from its current
            // opacity, and the container keeps a single instance.
            if (exitTimer.current !== null) {
                clearTimeout(exitTimer.current);
                exitTimer.current = null;
                setClosing(false);
            }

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
            if (exitTimer.current !== null) clearTimeout(exitTimer.current);
        },
        [],
    );

    const element =
        pending === null ? null : (
            <AveConfirmDialog
                {...pending.options}
                overlay={true}
                closing={closing}
                onResult={settle}
            />
        );

    return { confirm, element };
}
