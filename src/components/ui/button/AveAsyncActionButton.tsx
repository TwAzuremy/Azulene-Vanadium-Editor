import "./ave-async-action-button.scss";
import React, { useEffect, useState } from "react";
import type { ComponentSize } from "@type/components/component.type";
import { combinedClassName } from "@lib/dom/className.ts";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";

/**
 * How long the outgoing content takes to leave and the incoming one to arrive.
 *
 * Must match the `ave-async-content-in` / `ave-async-content-out` keyframes in
 * `ave-async-action-button.scss`, which use `--duration-fast` (200 ms). Callers
 * that chain states (see the background-image row) use it to know when the
 * button has settled.
 */
export const AVE_ASYNC_CONTENT_MS = 200;

/** Duration of the one-shot shake, matching `ave-async-shake` in the SCSS. */
export const AVE_ASYNC_SHAKE_MS = 420;

/** Accent palette of a status, mapped to a `--async-tone` pair in the SCSS. */
export type AveAsyncActionTone = "brand" | "success" | "error";

/**
 * One-shot entrance animation, played every time the state becomes current.
 *
 * - `"grow"` — the icon stretches out from length 0 (success).
 * - `"shake"` — the whole button rattles left and right (failure).
 */
export type AveAsyncActionAnimation = "none" | "grow" | "shake";

/** Everything the button renders for a single status. */
export type AveAsyncActionState = {
    /** Icon file in `src/assets/icons`, without the `.svg` suffix. */
    icon: string;
    /**
     * Size of {@link AveIcon}; defaults to its own default (`"medium"`). Use
     * `"small"` when the button itself is `small`.
     */
    iconSize?: ComponentSize;
    /**
     * Pack key of the label; the button renders `<AveText tKey={textKey} />`.
     * Omit it for an icon-only status: no text is rendered, the button collapses
     * to a square glyph target, and the caller must pass an `aria-label`.
     */
    textKey?: string;
    /** Accent pair; defaults to `"brand"` (`--color-brand` / `-subtle`). */
    tone?: AveAsyncActionTone;
    /** Keeps the icon spinning — the "busy" status of an async action. */
    spinning?: boolean;
    /** Entrance animation for the icon or the whole button. */
    animation?: AveAsyncActionAnimation;
};

/** Props for {@link AveAsyncActionButton}. */
export type AveAsyncActionButtonProps<TStatus extends string = string> = {
    /** Status to show now; a change animates the content swap. */
    status: TStatus;

    /** Descriptors by status. Every reachable status must have an entry. */
    states: Record<TStatus, AveAsyncActionState>;

    /** Maps to the shared `__size--<size>` modifiers; defaults to `"medium"`. */
    size?: ComponentSize;

    /** Blocks the click while another action is in flight. */
    disabled?: boolean;
} & Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "children" | "className" | "disabled" | "size"
>;

/**
 * Button whose icon and label are driven by an explicit status.
 *
 * The caller owns the state machine (which status follows which); this component
 * only guarantees that the swap looks continuous: the old content slides up and
 * out while the new one rises from below, and the status descriptor decides the
 * accent colour and the entrance animation.
 *
 * The swap uses two stacked layers — the leaving layer is absolutely positioned
 * so the incoming content defines the button width immediately. `leaving` is
 * cleared after {@link AVE_ASYNC_CONTENT_MS}; a new status arriving mid-swap
 * replaces it, so rapid transitions cannot strand a layer.
 *
 * Width still changes between statuses ("Upload image" vs "Uploading"); the
 * button is not width-locked on purpose, because a fixed width would either clip
 * translations or leave a hole in the settings row.
 *
 * A status without a `textKey` renders icon-only (`data-icon-only="true"`), which
 * the stylesheet turns into a square glyph target — the shape of a toolbar
 * toggle rather than a labelled pill.
 */
function AveAsyncActionButton<TStatus extends string = string>({
    status,
    states,
    size = "medium",
    disabled = false,
    onClick,
    ...props
}: AveAsyncActionButtonProps<TStatus>) {
    /** Status currently painted in the in-flow layer. */
    const [visible, setVisible] = useState<TStatus>(status);

    /** Status being slid away, if a swap is running. */
    const [leaving, setLeaving] = useState<TStatus | null>(null);

    /**
     * Whether a status swap has ever happened. The entrance animation is gated
     * on it: a freshly mounted button must not rise into place — the settings
     * page mounts it inline, and that mount animation reads as the status
     * "moving" on its own before the user has done anything.
     */
    const [hasSwapped, setHasSwapped] = useState(false);

    // Derive during render rather than in an effect so the outgoing content is
    // painted in the same commit as the incoming one — an effect would flash the
    // new status alone for one frame.
    if (status !== visible) {
        setLeaving(visible);
        setVisible(status);
        setHasSwapped(true);
    }

    useEffect(() => {
        if (leaving === null) return;

        const timer = window.setTimeout(() => setLeaving(null), AVE_ASYNC_CONTENT_MS);
        return () => window.clearTimeout(timer);
    }, [leaving]);

    function renderContent(target: TStatus, leavingLayer: boolean): React.ReactElement {
        const state = states[target];

        return (
            <span
                // Keyed by status so React remounts the layer and the entrance
                // animation replays even when the same status returns later.
                key={`${leavingLayer ? "leaving" : "current"}-${target}`}
                className={combinedClassName(
                    "ave-async-action-button__content",
                    leavingLayer && "ave-async-action-button__content--leaving",
                )}
                data-enter={!leavingLayer && hasSwapped ? "true" : undefined}
                aria-hidden={leavingLayer ? "true" : undefined}
            >
                <span
                    className={"ave-async-action-button__icon"}
                    data-spin={String(state.spinning === true)}
                    data-grow={String(state.animation === "grow")}
                >
                    <AveIcon name={state.icon} size={state.iconSize} />
                </span>
                {state.textKey === undefined ? null : (
                    <AveText tKey={state.textKey} canSelect={false} />
                )}
            </span>
        );
    }

    const current = states[visible];
    const iconOnly = current.textKey === undefined;

    return (
        <button
            type={"button"}
            className={combinedClassName(
                "ave-async-action-button",
                `ave-async-action-button__size--${size}`,
                `ave-async-action-button__tone--${current.tone ?? "brand"}`,
            )}
            data-animation={current.animation ?? "none"}
            data-busy={String(current.spinning === true)}
            data-icon-only={iconOnly ? "true" : undefined}
            aria-busy={current.spinning === true}
            aria-live={"polite"}
            disabled={disabled}
            onClick={onClick}
            {...props}
        >
            <span className={"ave-async-action-button__viewport"}>
                {leaving === null ? null : renderContent(leaving, true)}
                {renderContent(visible, false)}
            </span>
        </button>
    );
}

export default AveAsyncActionButton;
