import "./ave-tab-bar.scss";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import AveTabItem from "./AveTabItem.tsx";
import { useTabStore } from "@/stores/tab.ts";
import { useTabReorder } from "@features/tab-bar/useTabReorder.ts";
import { closeDocument, focusActiveDocument } from "@features/editor/session.ts";

/** Distance in pixels the list moves for one click on an arrow button. */
const SCROLL_STEP = 192;

/** Sub-pixel slack, so a fractional `scrollLeft` right after a smooth scroll still counts as an edge. */
const SCROLL_EPSILON = 1;

function AveTabBar() {
    const tabs = useTabStore((state) => state.tabs);
    const activeTabId = useTabStore((state) => state.activeTabId);
    const activateTab = useTabStore((state) => state.activateTab);
    const moveTab = useTabStore((state) => state.moveTab);

    /** The scroll container forwards its ref to the scrolling viewport. */
    const listRef = useRef<HTMLDivElement>(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);

    /** The copy of the dragged tab; the drag owns its position. */
    const ghostRef = useRef<HTMLDivElement>(null);

    const { draggingId, gapIndex, onPointerDown } = useTabReorder({
        listRef,
        onMove: moveTab,
        ghostRef,
    });

    /**
     * The tabs as the bar draws them while one of them is dragged.
     *
     * The dragged tab has no slot until the pointer has rested somewhere, and
     * then it takes the slot it would be dropped into — rendered, but not
     * painted. That way the bar is already showing the layout the drop will
     * produce, and committing the reorder moves nothing on screen.
     */
    const drawnTabs = useMemo(() => {
        if (draggingId === null) return tabs;

        const dragged = tabs.find((tab) => tab.id === draggingId);
        const rest = tabs.filter((tab) => tab.id !== draggingId);

        if (dragged === void 0 || gapIndex === null) return rest;

        const at = Math.max(0, Math.min(gapIndex, rest.length));

        return [...rest.slice(0, at), dragged, ...rest.slice(at)];
    }, [tabs, draggingId, gapIndex]);

    const draggedTab =
        draggingId === null ? null : (tabs.find((tab) => tab.id === draggingId) ?? null);

    /** Disable an arrow once the list is already at that end, or when it does not overflow at all. */
    const updateScrollBounds = useCallback(() => {
        const list = listRef.current;

        if (list === null) {
            setCanScrollLeft(false);
            setCanScrollRight(false);
            return;
        }

        setCanScrollLeft(list.scrollLeft > SCROLL_EPSILON);
        setCanScrollRight(list.scrollWidth - list.clientWidth - list.scrollLeft > SCROLL_EPSILON);
    }, []);

    // Tabs change the overflow without resizing the viewport, so re-measure after every render
    // that may have added, removed, or renamed an item.
    useLayoutEffect(() => {
        updateScrollBounds();
    }, [updateScrollBounds, tabs]);

    useEffect(() => {
        const list = listRef.current;

        if (list === null) return;

        list.addEventListener("scroll", updateScrollBounds, { passive: true });
        window.addEventListener("resize", updateScrollBounds);

        const resizeObserver = new ResizeObserver(updateScrollBounds);
        resizeObserver.observe(list);

        return () => {
            list.removeEventListener("scroll", updateScrollBounds);
            window.removeEventListener("resize", updateScrollBounds);
            resizeObserver.disconnect();
        };
    }, [updateScrollBounds]);

    // Opening a file from the explorer can put its tab past the visible part of
    // the bar; the newly active tab always stays in view, without a smooth
    // scroll that would fight the drag ghost.
    useEffect(() => {
        if (activeTabId === null) return;

        const list = listRef.current;
        const tab = list?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeTabId)}"]`);

        tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, [activeTabId]);

    const scrollList = useCallback((direction: -1 | 1) => {
        listRef.current?.scrollBy({ left: direction * SCROLL_STEP, behavior: "smooth" });
    }, []);

    // Stable identities keep `memo(AveTabItem)` useful: an inline arrow here
    // would re-render every tab on each bar render.
    const closeTab = useCallback((tabId: string) => void closeDocument(tabId), []);

    /**
     * Clicking a tab moves focus to the tab strip. Re-selecting the active tab
     * changes no state, so the content effect cannot restore it — hand focus
     * back to the editor here instead.
     */
    const selectTab = useCallback(
        (tabId: string) => {
            if (tabId === activeTabId) focusActiveDocument();
            else activateTab(tabId);
        },
        [activeTabId, activateTab],
    );

    return (
        <div className="ave-tab-bar">
            <AveButton
                className={"ave-tab-bar__scroll-left"}
                icon={<AveIcon name={"left"} />}
                disabled={!canScrollLeft}
                onClick={() => scrollList(-1)}
            />
            <AveScrollContainer className={"ave-tab-bar__list"} vertical={false} ref={listRef}>
                {drawnTabs.map((tab) => (
                    <AveTabItem
                        key={tab.id}
                        tabId={tab.id}
                        name={tab.name}
                        active={tab.id === activeTabId}
                        dragging={tab.id === draggingId}
                        onPointerDown={onPointerDown}
                        onSelect={selectTab}
                        onClose={closeTab}
                    />
                ))}
            </AveScrollContainer>
            <AveButton
                className={"ave-tab-bar__scroll-right"}
                icon={<AveIcon name={"right"} />}
                disabled={!canScrollRight}
                onClick={() => scrollList(1)}
            />
            <AveDivider direction={"vertical"} />
            <AveTooltip tip={<AveText tKey={"ave.editor.tab-bar.outline"} />} placement={"bottom"}>
                <AveButton icon={<AveIcon name={"outline"} size={"small"} />} size={"small"} />
            </AveTooltip>
            {/*
             * Portaled to the body: the copy has to follow the pointer across the
             * whole window, and the list itself clips what it scrolls. It stays
             * mounted so the drag can place it before the first frame paints.
             */}
            {createPortal(
                <div
                    ref={ghostRef}
                    className={"ave-tab-bar__ghost"}
                    data-dragging={draggedTab === null ? void 0 : "true"}
                    aria-hidden={"true"}
                >
                    <AveIcon name={"file"} size={"small"} />
                    <span className={"ave-tab-bar__name"}>{draggedTab?.name ?? ""}</span>
                </div>,
                document.body,
            )}
        </div>
    );
}

export default AveTabBar;
