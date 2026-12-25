import type { PointerEvent as ReactPointerEvent } from "react";
import { memo } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { useDocStore } from "@/stores/doc.ts";
import { useConfigStore } from "@/stores/config.ts";

type AveFileTabItemProps = {
    /** Absolute path of the file the tab stands for; also the drag's handle. */
    tabId: string;

    /** File name shown in the tab. */
    name: string;

    /** Whether this tab is the active one; rendered as `data-active`. */
    active?: boolean;

    /** Whether this tab is the one being dragged; rendered as `data-dragging`. */
    dragging?: boolean;

    /**
     * Whether this tab has just been dropped; rendered as `data-landed`. It
     * paints leaning for a frame and then straightens out in place, so the tilt
     * the drag copy carried is handed over instead of fading away with it.
     */
    landed?: boolean;

    /**
     * Whether this tab is playing its close shrink; rendered as `data-closing`.
     * The tab is still in the store while this is set, so it keeps its slot.
     */
    closing?: boolean;

    /** Selects the tab; the active state itself is owned by the caller. */
    onSelect?: (tabId: string) => void;

    /** Closes the tab; the close button never selects it. */
    onClose?: (tabId: string) => void;

    /**
     * Records a press, which the bar may turn into a reordering drag.
     *
     * The press is reported rather than acted on here so that everything about
     * a reorder — the threshold, the copy that follows the pointer, the slots —
     * lives with the list rather than in one of its items.
     */
    onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
};

/** Save/load state the tab's status mark reflects. */
type FileTabStatus = "clean" | "loading" | "dirty" | "conflict" | "error";

/**
 * One file tab of {@link AveFileTabBar}.
 *
 * The active state is a `data-active` attribute rather than a class: `"false"`
 * is a truthy string under CSS attribute selectors, so it must be written for
 * both states and never compared as a boolean. `data-dragging` follows the same
 * rule; while it is set the tab is still mounted — it keeps the slot the drop
 * will land in — but it is not painted, because a copy of it follows the
 * pointer instead.
 *
 * Each tab subscribes to its own document metadata, so a save state change
 * repaints one tab rather than the whole bar. The store value is the document
 * object itself, which stays identical between unrelated updates.
 */
function AveFileTabItem({
    tabId,
    name,
    active = false,
    dragging = false,
    landed = false,
    closing = false,
    onSelect,
    onClose,
    onPointerDown,
}: AveFileTabItemProps) {
    const meta = useDocStore((state) => state.docs[tabId]);
    const autosaveEnabled = useConfigStore(
        (state) => state.config?.editor?.autosaveEnabled !== false,
    );

    const status: FileTabStatus | null =
        meta === undefined
            ? null
            : meta.phase === "error"
              ? "error"
              : meta.saveState === "conflict"
                ? "conflict"
                : meta.saveState === "failed"
                  ? "error"
                  : meta.phase === "opening" || meta.phase === "loading"
                    ? "loading"
                    : (meta.saveState === "pending" || meta.saveState === "writing") &&
                        !autosaveEnabled
                      ? "dirty"
                      : "clean";

    return (
        <div
            className={"ave-file-tab-bar__tab"}
            data-file-tab-id={tabId}
            // Opts the tab into the app's custom context menu; the tab bar owns
            // the provider that decides which items a right-click shows.
            data-context-menu={"enable"}
            data-active={String(active)}
            data-dragging={dragging ? "true" : void 0}
            data-landed={landed ? "true" : void 0}
            data-closing={closing ? "true" : void 0}
            title={tabId}
            onClick={() => onSelect?.(tabId)}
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
                onClose?.(tabId);
            }}
        >
            <AveIcon name={"file"} size={"small"} />
            <span className={"ave-file-tab-bar__name"}>{name}</span>
            {status !== null && status !== "clean" && (
                <span
                    className={"ave-file-tab-bar__status"}
                    data-status={status}
                    aria-hidden={"true"}
                />
            )}
            <AveButton
                icon={<AveIcon name={"close"} size={"small"} />}
                size={"small"}
                onClick={(event) => {
                    // The close button must not bubble into the row and select
                    // the tab it is closing.
                    event.stopPropagation();
                    onClose?.(tabId);
                }}
            />
        </div>
    );
}

export default memo(AveFileTabItem);
