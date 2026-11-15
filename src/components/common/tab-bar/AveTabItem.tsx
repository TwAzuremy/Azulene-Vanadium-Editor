import type { PointerEvent as ReactPointerEvent } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";

type AveTabItemProps = {
    /** Absolute path of the file the tab stands for; also the drag's handle. */
    tabId: string;

    /** File name shown in the tab. */
    name: string;

    /** Whether this tab is the active one; rendered as `data-active`. */
    active?: boolean;

    /** Whether this tab is the one being dragged; rendered as `data-dragging`. */
    dragging?: boolean;

    /** Selects the tab; the active state itself is owned by the caller. */
    onSelect?: () => void;

    /** Closes the tab; the close button never selects it. */
    onClose?: () => void;

    /**
     * Records a press, which the bar may turn into a reordering drag.
     *
     * The press is reported rather than acted on here so that everything about
     * a reorder — the threshold, the copy that follows the pointer, the slots —
     * lives with the list rather than in one of its items.
     */
    onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
};

/**
 * One file tab of {@link AveTabBar}.
 *
 * The active state is a `data-active` attribute rather than a class: `"false"`
 * is a truthy string under CSS attribute selectors, so it must be written for
 * both states and never compared as a boolean. `data-dragging` follows the same
 * rule; while it is set the tab is still mounted — it keeps the slot the drop
 * will land in — but it is not painted, because a copy of it follows the
 * pointer instead.
 *
 * Selecting is left to the caller (`onSelect`), because which tab is active is
 * list-wide state owned by {@link AveTabBar}.
 *
 * A middle click closes the tab, the way browser tabs and editor tabs do. It is
 * `auxclick`, not `mousedown`: the press itself starts nothing, so a middle
 * press that turns into a scroll gesture still leaves the tab alone. The press
 * is still cancelled so the webview does not arm its autoscroll cursor.
 */
function AveTabItem({
    tabId,
    name,
    active = false,
    dragging = false,
    onSelect,
    onClose,
    onPointerDown,
}: AveTabItemProps) {
    return (
        <div
            className={"ave-tab-bar__tab"}
            data-tab-id={tabId}
            data-active={String(active)}
            data-dragging={dragging ? "true" : void 0}
            onClick={onSelect}
            onPointerDown={onPointerDown}
            onMouseDown={(event) => {
                if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
                // `onClick` only answers the primary button, so a middle click
                // cannot select the tab on its way to closing it.
                if (event.button !== 1) return;

                event.preventDefault();
                event.stopPropagation();
                onClose?.();
            }}
        >
            <AveIcon name={"file"} size={"small"} />
            <span className={"ave-tab-bar__name"}>{name}</span>
            <AveButton
                icon={<AveIcon name={"close"} size={"small"} />}
                size={"small"}
                onClick={(event) => {
                    // The close button must not bubble into the row and select
                    // the tab it is closing.
                    event.stopPropagation();
                    onClose?.();
                }}
            />
        </div>
    );
}

export default AveTabItem;
