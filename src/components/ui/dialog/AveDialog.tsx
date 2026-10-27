import React, { forwardRef, useEffect, useMemo } from "react";
import "./ave-dialog.scss";
import { combinedClassName } from "@features/element/idProcessing.ts";
import { useDialogStore } from "@/stores/dialog.ts";

/**
 * Props for {@link AveDialog}.
 *
 * Extends `HTMLAttributes<HTMLDivElement>`: anything not consumed here
 * (`style`, `aria-*`, `data-*`, extra class names, event handlers, …) is
 * forwarded to the root `<div>`.
 *
 * Two props are handled specially:
 *
 * - `className` is **merged** with the built-in `ave-dialog` class rather
 *   than replacing it, so overrides should target a different class or rely
 *   on source order.
 * - `onClick` passed in `props` is overridden by the mask-click handler
 *   below. To react to clicks on the dialog body, attach handlers to the
 *   content element instead.
 *
 * `ref` is forwarded to the root `<div>`.
 */
export type AveDialogProps = React.HTMLAttributes<HTMLDivElement>;

/**
 * Dialog renderer — see the module docs for the mounting and rendering
 * model.
 *
 * @example
 * ```tsx
 * // Once, near the app root:
 * <AveDialog />
 * ```
 */
const AveDialog = forwardRef<HTMLDivElement, AveDialogProps>((
    {
        className, ...props
    }, ref) => {
    // Store subscriptions. `show` / `id` / `content` / `maskClosable` are the
    // renderable state; `close` is the stable action used by every dismiss
    // path below.
    const show = useDialogStore((s) => s.show);
    const id = useDialogStore((s) => s.id);
    const content = useDialogStore((s) => s.content);
    const maskClosable = useDialogStore((s) => s.maskClosable);
    const close = useDialogStore((s) => s.close);

    // Resolve `content` for rendering. A `DialogRender` is invoked with the
    // store's `close`, so content can commit a value back to the awaiting
    // `showModal` caller. Deps are `[content, close]` on purpose: `close` is
    // a stable store action, so this memo only re-runs when `content`
    // changes — i.e. a render function is not re-invoked on every store
    // update, only on a new `showModal`.
    const rendered = useMemo(
        () => (typeof content === "function" ? content({ close }) : content),

        [ content, close ],
    );

    // ESC closes. The listener is registered only while the dialog is
    // visible, so an idle host costs nothing and Escape pressed elsewhere is
    // not swallowed.
    useEffect(() => {
        if (!show) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") close();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [ show, close ]);

    // Lock body scroll while visible, restoring the previous value on hide so
    // a dialog opened over a page that already manages `overflow` does not
    // clobber it.
    useEffect(() => {
        if (!show) return;

        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        return () => {
            document.body.style.overflow = prev;
        };
    }, [ show ]);

    return (
        <div
            { ...props }
            className={ combinedClassName("ave-dialog", className) }
            data-show={ show }
            ref={ ref }
            onClick={ (e) => {
                // Mask click: the root div is the mask (per ave-dialog.scss),
                // so a click whose target is also `currentTarget` hit the mask
                // itself rather than a descendant. `maskClosable === false`
                // (e.g. confirmations) opts out entirely.
                if (!maskClosable) return;
                if (e.target === e.currentTarget) close();
            } }
        >
            <React.Fragment key={ id }>{ rendered }</React.Fragment>
        </div>
    );
});

export default AveDialog;