import "./ave-inline-confirm.scss";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import { combinedClassName } from "@lib/dom/className.ts";

export type AveInlineConfirmProps = {
    message: ReactNode;
    confirmLabel: ReactNode;
    cancelLabel?: ReactNode;
    danger?: boolean;
    busy?: boolean;
    onConfirm: () => void | Promise<void>;
    onCancel: () => void;
    className?: string;
};

/** Compact, non-modal confirmation used inside a settings row. */
function AveInlineConfirm({
    message,
    confirmLabel,
    cancelLabel = "Cancel",
    danger = false,
    busy = false,
    onConfirm,
    onCancel,
    className,
}: AveInlineConfirmProps) {
    const [pending, setPending] = useState(false);
    const cancelRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
        if (event.key !== "Escape" || pending || busy) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
    }

    async function confirm(): Promise<void> {
        if (pending || busy) return;
        setPending(true);
        try {
            await onConfirm();
        } finally {
            setPending(false);
        }
    }

    return (
        <div
            className={combinedClassName("ave-inline-confirm", className)}
            role="group"
            aria-live="polite"
            data-ave-inline-confirm
            onKeyDown={onKeyDown}
        >
            <span className="ave-inline-confirm__message">{message}</span>
            <div className="ave-inline-confirm__actions">
                <AveButton
                    ref={cancelRef}
                    className="ave-inline-confirm__cancel"
                    size="small"
                    text={<span>{cancelLabel}</span>}
                    disabled={pending || busy}
                    onClick={onCancel}
                />
                <AveButton
                    className={combinedClassName(
                        "ave-inline-confirm__confirm",
                        danger && "ave-inline-confirm__confirm--danger",
                    )}
                    size="small"
                    variant="primary"
                    text={<span>{confirmLabel}</span>}
                    disabled={pending || busy}
                    onClick={() => void confirm()}
                />
            </div>
        </div>
    );
}

export default AveInlineConfirm;
