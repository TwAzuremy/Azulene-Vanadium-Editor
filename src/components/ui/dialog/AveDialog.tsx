import React, { forwardRef, useEffect, useMemo } from "react";
import "./ave-dialog.scss";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { useDialogStore } from "@/stores/dialog.ts";

/**
 * Props of {@link AveDialog}. Native `<div>` attributes are forwarded to the root
 * element, with one exception: `className` is **merged** with the built-in
 * `ave-dialog` class instead of replacing it. A caller-supplied `onClick` still
 * runs, before the built-in mask-click handling. `ref` goes to the root `<div>`.
 */
export type AveDialogProps = React.HTMLAttributes<HTMLDivElement>;

/**
 * Renders whatever the dialog store currently holds; mount it once near the app
 * root.
 */
const AveDialog = forwardRef<HTMLDivElement, AveDialogProps>(
    ({ className, onClick, ...props }, ref) => {
        const show = useDialogStore((s) => s.show);
        const id = useDialogStore((s) => s.id);
        const content = useDialogStore((s) => s.content);
        const maskClosable = useDialogStore((s) => s.maskClosable);
        const escapeClosable = useDialogStore((s) => s.escapeClosable);
        const close = useDialogStore((s) => s.close);

        // Deps are `[content, close]` on purpose: `close` is a stable store action, so a
        // render function is only re-invoked on a new `showModal`, not on every store
        // update. It receives `close` so content can commit a value to the caller.
        const rendered = useMemo(
            () => (typeof content === "function" ? content({ close }) : content),

            [content, close],
        );

        // Registered only while visible: an idle host costs nothing, and Escape pressed
        // elsewhere is not swallowed. `escapeClosable === false` (destructive
        // confirmations) keeps Escape from dismissing the dialog.
        useEffect(() => {
            if (!show || !escapeClosable) return;
            const onKey = (e: KeyboardEvent) => {
                if (e.key === "Escape") close();
            };
            window.addEventListener("keydown", onKey);
            return () => window.removeEventListener("keydown", onKey);
        }, [escapeClosable, show, close]);

        // Restore the previous value on hide, so a dialog opened over a page that
        // already manages `overflow` does not clobber it.
        useEffect(() => {
            if (!show) return;

            const prev = document.body.style.overflow;
            document.body.style.overflow = "hidden";

            return () => {
                document.body.style.overflow = prev;
            };
        }, [show]);

        return (
            <div
                {...props}
                className={combinedClassName("ave-dialog", className)}
                data-show={show}
                ref={ref}
                onClick={(e) => {
                    // Let the caller's handler see every click — including one that
                    // also dismisses the mask — rather than silently swallowing it.
                    onClick?.(e);

                    // The root div is the mask (per ave-dialog.scss), so a click whose
                    // target is also `currentTarget` hit the mask itself, not a
                    // descendant. `maskClosable === false` (confirmations) opts out.
                    if (!maskClosable) return;
                    if (e.target === e.currentTarget) close();
                }}
            >
                <React.Fragment key={id}>{rendered}</React.Fragment>
            </div>
        );
    },
);

export default AveDialog;
