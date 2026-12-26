import "./ave-banner.scss";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useEntered } from "@lib/dom/motion.ts";
import { combinedClassName } from "@lib/dom/className.ts";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import { log } from "@/log/log.ts";

export type AveBannerTone = "error" | "warning" | "info" | "success";

export type AveBannerAction = {
    id: string;
    label: ReactNode;
    variant?: "primary" | "ghost" | "danger";
    disabled?: boolean;
    title?: string;
    /** Changes the left-hand text and asks again inside the same banner. */
    confirm?: {
        message: ReactNode;
        confirmLabel: ReactNode;
        cancelLabel?: ReactNode;
    };
    onSelect: () => void | Promise<void>;
};

type AveBannerProps = {
    tone?: AveBannerTone;
    title?: ReactNode;
    message?: ReactNode;
    actions?: readonly AveBannerAction[];
    className?: string;
    compact?: boolean;
    /** Set to false to collapse the row; the parent unmounts it after the exit transition. */
    open?: boolean;
    role?: "status" | "alert";
    children?: ReactNode;
};

type TextDirection = "up" | "down";

type LeavingText = {
    id: number;
    node: ReactNode;
    direction: TextDirection;
};

const TONE_ICONS: Record<AveBannerTone, string> = {
    error: "error",
    warning: "warning",
    info: "info",
    success: "success",
};

/**
 * One-line document/explorer notice: short explanation on the left, actions on
 * the right. Confirmation for a destructive action happens in this same row —
 * no modal is opened and focus is not taken until an action is clicked.
 */
function AveBanner({
    tone = "info",
    title,
    message,
    actions = [],
    className,
    compact = false,
    open = true,
    role = "status",
    children,
}: AveBannerProps) {
    const entered = useEntered();
    const [confirming, setConfirming] = useState<AveBannerAction | null>(null);
    const [busy, setBusy] = useState(false);
    const [leavingText, setLeavingText] = useState<LeavingText | null>(null);
    const [textMotion, setTextMotion] = useState<TextDirection | null>(null);
    const leavingCount = useRef(0);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const triggers = useRef(new Map<string, HTMLButtonElement>());

    useEffect(() => {
        if (confirming !== null) cancelRef.current?.focus();
    }, [confirming]);

    useEffect(() => {
        if (leavingText === null) return;

        // `animationend` normally clears this first; the timer is a fallback
        // for reduced motion and for browsers that skip the animation.
        const duration = stringToMilliseconds(getCssVar("--duration-overlay")) ?? 180;
        const timer = window.setTimeout(() => {
            setLeavingText((current) => (current?.id === leavingText.id ? null : current));
        }, duration + 40);

        return () => window.clearTimeout(timer);
    }, [leavingText]);

    function beginTextTransition(node: ReactNode, direction: TextDirection): void {
        leavingCount.current += 1;
        setLeavingText({ id: leavingCount.current, node, direction });
        setTextMotion(direction);
    }

    function confirmText(action: AveBannerAction): ReactNode {
        return <span className="ave-banner__message">{action.confirm?.message}</span>;
    }

    const idleText = (
        <>
            {title !== undefined ? <span className="ave-banner__title">{title}</span> : null}
            {message !== undefined ? <span className="ave-banner__message">{message}</span> : null}
        </>
    );

    async function run(action: AveBannerAction): Promise<void> {
        if (busy) return;
        setBusy(true);
        try {
            await action.onSelect();
            if (confirming !== null) {
                beginTextTransition(confirmText(confirming), "down");
            }
            setConfirming(null);
        } catch (error) {
            log.error(`Banner action "${action.id}" failed:`, error);
        } finally {
            setBusy(false);
        }
    }

    function cancelConfirm(): void {
        const previous = confirming;
        if (previous !== null) {
            beginTextTransition(confirmText(previous), "down");
        }
        setConfirming(null);
        if (previous === null) return;
        requestAnimationFrame(() => triggers.current.get(previous.id)?.focus());
    }

    function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
        if (event.key !== "Escape" || confirming === null) return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy) cancelConfirm();
    }

    const activeActions = confirming === null ? actions : null;

    return (
        <div className="ave-banner__presence" data-open={open && entered}>
            <div
                className={combinedClassName(
                    "ave-banner",
                    `ave-banner--${tone}`,
                    compact && "ave-banner--compact",
                    className,
                )}
                role={role}
                data-entered={entered}
                data-confirming={confirming !== null}
                onKeyDown={onKeyDown}
            >
                <div className="ave-banner__inner">
                    <div
                        className="ave-banner__text"
                        title={typeof message === "string" ? message : undefined}
                    >
                        <AveIcon name={TONE_ICONS[tone]} size="small" aria-hidden="true" />
                        <div className="ave-banner__copy">
                            {leavingText !== null ? (
                                <div
                                    key={`leaving-${leavingText.id}`}
                                    className="ave-banner__copy-layer ave-banner__copy-layer--leaving"
                                    data-direction={leavingText.direction}
                                    aria-hidden="true"
                                    onAnimationEnd={() => {
                                        setLeavingText((current) =>
                                            current?.id === leavingText.id ? null : current,
                                        );
                                    }}
                                >
                                    {leavingText.node}
                                </div>
                            ) : null}
                            <div
                                key={confirming === null ? "idle" : `confirm-${confirming.id}`}
                                className="ave-banner__copy-layer"
                                data-direction={textMotion ?? undefined}
                            >
                                {confirming === null ? idleText : confirmText(confirming)}
                            </div>
                        </div>
                    </div>
                    {children}
                    {activeActions !== null && activeActions.length > 0 ? (
                        <div className="ave-banner__actions">
                            {activeActions.map((action) => (
                                <AveButton
                                    key={action.id}
                                    ref={(node) => {
                                        if (node === null) triggers.current.delete(action.id);
                                        else triggers.current.set(action.id, node);
                                    }}
                                    className={combinedClassName(
                                        "ave-banner__action",
                                        action.variant === "danger" && "ave-banner__action--danger",
                                    )}
                                    size="small"
                                    variant={
                                        action.variant === "danger" ? "primary" : "transparent"
                                    }
                                    disabled={busy || action.disabled}
                                    title={action.title}
                                    text={<span>{action.label}</span>}
                                    onClick={() => {
                                        if (action.confirm === undefined) {
                                            void run(action);
                                        } else {
                                            beginTextTransition(idleText, "up");
                                            setConfirming(action);
                                        }
                                    }}
                                />
                            ))}
                        </div>
                    ) : null}
                    {confirming !== null ? (
                        <div className="ave-banner__actions">
                            <AveButton
                                ref={cancelRef}
                                className="ave-banner__action"
                                size="small"
                                variant="transparent"
                                disabled={busy}
                                text={<span>{confirming.confirm?.cancelLabel ?? "Cancel"}</span>}
                                onClick={cancelConfirm}
                            />
                            <AveButton
                                className={combinedClassName(
                                    "ave-banner__action",
                                    "ave-banner__action--confirm",
                                    confirming.variant === "danger" && "ave-banner__action--danger",
                                )}
                                size="small"
                                variant={
                                    confirming.variant === "danger" ? "primary" : "transparent"
                                }
                                disabled={busy}
                                text={<span>{confirming.confirm?.confirmLabel}</span>}
                                onClick={() => void run(confirming)}
                            />
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

export default AveBanner;
