import "./ave-tab-bar.scss";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import AveTabItem from "./AveTabItem.tsx";
import { useTabStore } from "@/stores/tab.ts";

/** Distance in pixels the list moves for one click on an arrow button. */
const SCROLL_STEP = 192;

/** Sub-pixel slack, so a fractional `scrollLeft` right after a smooth scroll still counts as an edge. */
const SCROLL_EPSILON = 1;

function AveTabBar() {
    const tabs = useTabStore((state) => state.tabs);
    const activeTabId = useTabStore((state) => state.activeTabId);
    const activateTab = useTabStore((state) => state.activateTab);
    const closeTab = useTabStore((state) => state.closeTab);

    /** The scroll container forwards its ref to the scrolling viewport. */
    const listRef = useRef<HTMLDivElement>(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);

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

    const scrollList = useCallback((direction: -1 | 1) => {
        listRef.current?.scrollBy({ left: direction * SCROLL_STEP, behavior: "smooth" });
    }, []);

    return (
        <div className="ave-tab-bar">
            <AveButton
                className={"ave-tab-bar__scroll-left"}
                icon={<AveIcon name={"left"} />}
                disabled={!canScrollLeft}
                onClick={() => scrollList(-1)}
            />
            <AveScrollContainer className={"ave-tab__list"} vertical={false} ref={listRef}>
                {tabs.map((tab) => (
                    <AveTabItem
                        key={tab.id}
                        name={tab.name}
                        active={tab.id === activeTabId}
                        onSelect={() => activateTab(tab.id)}
                        onClose={() => closeTab(tab.id)}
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
        </div>
    );
}

export default AveTabBar;
