import "./ave-file-tab-bar.scss";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import AveFileTabItem from "./AveFileTabItem.tsx";
import AveFileTabMenu from "./AveFileTabMenu.tsx";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { useContextMenuProvider } from "@/stores/contextMenu.ts";
import { useFileTabReorder } from "@features/file-tab/useFileTabReorder.ts";
import { closeDocument, requestEditorFocus } from "@features/editor/session.ts";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";

/** Distance in pixels the list moves for one click on an arrow button. */
const SCROLL_STEP = 192;

/** Sub-pixel slack, so a fractional `scrollLeft` right after a smooth scroll still counts as an edge. */
const SCROLL_EPSILON = 1;

function AveFileTabBar() {
    const tabs = useFileTabStore((state) => state.tabs);
    const activeTabId = useFileTabStore((state) => state.activeTabId);
    const activateFileTab = useFileTabStore((state) => state.activateFileTab);
    const moveFileTab = useFileTabStore((state) => state.moveFileTab);

    /** The scroll container forwards its ref to the scrolling viewport. */
    const listRef = useRef<HTMLDivElement>(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);

    /** The copy of the dragged tab; the drag owns its position. */
    const ghostRef = useRef<HTMLDivElement>(null);

    const { draggingId, gapIndex, landedId, onPointerDown } = useFileTabReorder({
        listRef,
        onMove: moveFileTab,
        ghostRef,
    });

    /**
     * Tabs that are playing their close shrink. The ref is the source of truth so
     * a second close on the same tab is a no-op; the state only exists to repaint.
     */
    const closingRef = useRef<Set<string>>(new Set());
    const [closingIds, setClosingIds] = useState<ReadonlySet<string>>(() => new Set<string>());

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
        const tab = list?.querySelector<HTMLElement>(
            `[data-file-tab-id="${CSS.escape(activeTabId)}"]`,
        );

        tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, [activeTabId]);

    const scrollList = useCallback((direction: -1 | 1) => {
        listRef.current?.scrollBy({ left: direction * SCROLL_STEP, behavior: "smooth" });
    }, []);

    // Stable identities keep `memo(AveFileTabItem)` useful: an inline arrow here
    // would re-render every tab on each bar render.
    //
    // Closing is delayed by one exit duration. The tab has already left the store
    // by then; until it does, it keeps its slot and plays its shrink, so the
    // strip does not snap the remaining tabs into place first.
    const closeFileTab = useCallback((tabId: string) => {
        if (closingRef.current.has(tabId)) return;

        closingRef.current.add(tabId);
        setClosingIds(new Set(closingRef.current));

        const exitMs = stringToMilliseconds(getCssVar("--duration-micro")) ?? 120;

        window.setTimeout(() => {
            void closeDocument(tabId);

            closingRef.current.delete(tabId);
            setClosingIds(new Set(closingRef.current));
        }, exitMs);
    }, []);

    /**
     * Clicking a tab moves focus to the tab strip. Re-selecting the active tab
     * changes no state, so the content effect cannot restore it — hand focus
     * back to the editor here instead.
     */
    const selectTab = useCallback(
        (tabId: string) => {
            if (tabId === activeTabId) requestEditorFocus();
            else activateFileTab(tabId);
        },
        [activeTabId, activateFileTab],
    );

    // A tab opts into the custom menu through `data-context-menu="enable"` in
    // `AveFileTabItem`; this provider only decides *which* menu a right-click
    // shows. The pivot tab comes from the clicked element, so one provider
    // serves every tab.
    useContextMenuProvider(
        (context) => context.target.closest("[data-file-tab-id]") !== null,
        () => (api) => {
            const tabId = api.target.closest<HTMLElement>("[data-file-tab-id]")?.dataset.fileTabId;

            return tabId === void 0 ? null : <AveFileTabMenu tabId={tabId} close={api.close} />;
        },
    );

    return (
        <div className="ave-file-tab-bar">
            <AveButton
                className={"ave-file-tab-bar__scroll-left"}
                icon={<AveIcon name={"left"} />}
                disabled={!canScrollLeft}
                onClick={() => scrollList(-1)}
            />
            <AveScrollContainer className={"ave-file-tab-bar__list"} vertical={false} ref={listRef}>
                {drawnTabs.map((tab) => (
                    <AveFileTabItem
                        key={tab.id}
                        tabId={tab.id}
                        name={tab.name}
                        active={tab.id === activeTabId}
                        dragging={tab.id === draggingId}
                        landed={tab.id === landedId}
                        closing={closingIds.has(tab.id)}
                        onPointerDown={onPointerDown}
                        onSelect={selectTab}
                        onClose={closeFileTab}
                    />
                ))}
            </AveScrollContainer>
            <AveButton
                className={"ave-file-tab-bar__scroll-right"}
                icon={<AveIcon name={"right"} />}
                disabled={!canScrollRight}
                onClick={() => scrollList(1)}
            />
            <AveDivider direction={"vertical"} />
            <AveTooltip tip={<AveText tKey={"ave.editor.file-tab.outline"} />} placement={"bottom"}>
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
                    className={"ave-file-tab-bar__ghost"}
                    data-dragging={draggedTab === null ? void 0 : "true"}
                    aria-hidden={"true"}
                >
                    <AveIcon name={"file"} size={"small"} />
                    <span className={"ave-file-tab-bar__name"}>{draggedTab?.name ?? ""}</span>
                </div>,
                document.body,
            )}
        </div>
    );
}

export default AveFileTabBar;
