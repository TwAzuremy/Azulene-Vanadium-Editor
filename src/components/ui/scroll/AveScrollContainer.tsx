import "./ave-scroll-container.scss";
import React, { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";

/** The two axes a scroll container can scroll along. */
type AveScrollContainerAxis = "vertical" | "horizontal";

/**
 * Props of {@link AveScrollContainer}. Native `<div>` attributes are forwarded to the
 * root element; `className` is **merged** with `ave-scroll-container`.
 *
 * The root is the sizing box: give it a height (and width) through its own styles,
 * because the viewport fills it and the content never grows the root.
 *
 * The forwarded `ref` points at the scrolling viewport, not at the root, so it
 * can be handed to a virtualizer as its scroll element.
 */
export type AveScrollContainerProps = {
    /**
     * Enables vertical scrolling and its custom scrollbar. Turning it off hides
     * vertical overflow instead of just hiding the bar.
     *
     * @default true
     */
    vertical?: boolean;

    /**
     * Enables horizontal scrolling and its custom scrollbar. Turning it off
     * hides horizontal overflow instead of just hiding the bar.
     *
     * @default true
     */
    horizontal?: boolean;

    /**
     * Whether the custom scrollbars are shown.
     *
     * The bars only mirror the native scroll position: scrolling itself stays
     * native either way (wheel, trackpad, keyboard, focus). Turning them off
     * drops the tracks and skips the measurement pipeline that feeds them —
     * both observers, the `load` listener and the scroll measurement — which is
     * the expensive part of this component. The edge fade still measures when
     * it is on, because its sides come from the same metrics.
     *
     * @default true
     */
    scrollbar?: boolean;

    /**
     * Fades the edges that still have content hidden beyond them, so the
     * content dissolves where it is cut off. A side whose content is fully
     * visible (the top of the list, the right end of a row) stays sharp.
     *
     * Only enabled axes fade, so a vertical-only container never fades left or
     * right. The gradient length comes from `--scroll-fade-size`.
     *
     * @default false
     */
    fade?: boolean;
} & React.HTMLAttributes<HTMLDivElement>;

/** Geometry of one custom scrollbar, in CSS pixels. */
type AveScrollContainerBar = {
    /** Length of the slider along the track. */
    size: number;

    /** Slider offset from the start of the track. */
    offset: number;

    /** Whether the content is longer than the viewport on this axis. */
    scrollable: boolean;

    /** Whether no content is hidden before the viewport's start edge. */
    atStart: boolean;

    /** Whether no content is hidden past the viewport's end edge. */
    atEnd: boolean;
};

type AveScrollContainerBars = Record<AveScrollContainerAxis, AveScrollContainerBar>;

/** Bar used before the first measurement, and whenever the axis cannot scroll. */
const EMPTY_BAR: AveScrollContainerBar = {
    size: 0,
    offset: 0,
    scrollable: false,
    atStart: true,
    atEnd: true,
};

/**
 * Slack for the edge checks, in CSS pixels.
 *
 * `scrollTop` can land a fraction short of the end (zooming, fractional layout),
 * and a fade band that refuses to disappear at the very edge looks stuck.
 */
const EDGE_EPSILON = 1;

/**
 * Shortest slider the component will paint.
 *
 * A slider proportional to `clientSize / scrollSize` becomes a few pixels tall
 * on very long content and impossible to grab; this floor keeps it draggable at
 * the cost of overstating the visible fraction, which the native bar does too.
 */
const MIN_SLIDER_SIZE = 24;

/**
 * Whether the platform was asked to avoid non-essential animation.
 *
 * Track clicks fall back to an instant jump when it returns true: the content
 * still goes where the click points, only the tween is skipped.
 */
function prefersReducedMotion(): boolean {
    return (
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
}

/**
 * Bars are painted next to the viewport, not inside it, so wheel gestures that
 * land on them have to be forwarded to the viewport explicitly.
 */
const TRACK_SELECTOR = ".ave-scroll-container__track";

/**
 * Class of the scrolling viewport. A container nested inside another one is
 * recognized by the viewport between the pointer and this root: the wheel belongs
 * to that inner container and must not be replayed here.
 */
const VIEWPORT_SELECTOR = ".ave-scroll-container__viewport";

/**
 * Derives one scrollbar from the viewport's scroll metrics.
 *
 * `scrollSize`/`clientSize` are `scrollHeight`/`clientHeight` (or the width
 * pair); the track is assumed to span the whole viewport, so the slider length
 * is the visible fraction of the track.
 */
function measureBar(
    scrollSize: number,
    clientSize: number,
    scrollOffset: number,
): AveScrollContainerBar {
    if (clientSize <= 0 || scrollSize <= clientSize) return EMPTY_BAR;

    // Clamped to the track: a viewport shorter than the length floor would
    // otherwise produce a slider that cannot move and overflows the track.
    const size = Math.min(
        Math.max((clientSize / scrollSize) * clientSize, MIN_SLIDER_SIZE),
        clientSize,
    );
    const offsetRange = clientSize - size;
    const scrollRange = scrollSize - clientSize;
    const offset = scrollRange === 0 ? 0 : (scrollOffset / scrollRange) * offsetRange;

    return {
        size,
        offset,
        scrollable: true,
        atStart: scrollOffset <= EDGE_EPSILON,
        atEnd: scrollOffset >= scrollRange - EDGE_EPSILON,
    };
}

/** Whether a measurement would change anything, so idle observers stay cheap. */
function barsEqual(a: AveScrollContainerBars, b: AveScrollContainerBars): boolean {
    return (
        a.vertical.size === b.vertical.size &&
        a.vertical.offset === b.vertical.offset &&
        a.vertical.scrollable === b.vertical.scrollable &&
        a.vertical.atStart === b.vertical.atStart &&
        a.vertical.atEnd === b.vertical.atEnd &&
        a.horizontal.size === b.horizontal.size &&
        a.horizontal.offset === b.horizontal.offset &&
        a.horizontal.scrollable === b.horizontal.scrollable &&
        a.horizontal.atStart === b.horizontal.atStart &&
        a.horizontal.atEnd === b.horizontal.atEnd
    );
}

/** Values captured when a slider drag starts, so the move handler stays pure math. */
type AveScrollContainerDrag = {
    axis: AveScrollContainerAxis;

    /** Pointer position at pointer-down, on the drag axis. */
    startPointer: number;

    /** Viewport `scrollTop`/`scrollLeft` at pointer-down. */
    startScroll: number;

    /** How far the content can scroll, in CSS pixels. */
    scrollRange: number;

    /** How far the slider itself can travel, in CSS pixels. */
    offsetRange: number;
};

/**
 * A scroll container with overlay scrollbars.
 *
 * The native scrollbars are hidden but scrolling still works natively (wheel,
 * trackpad, keyboard, focus), so custom bars only mirror `scrollTop`/`scrollLeft`
 * and can be dragged. Wheel gestures are routed to the horizontal axis when
 * vertical scrolling is off, or when Shift is held. Bars are transparent by
 * default and revealed by CSS on `:hover`, which is why nothing here toggles
 * their visibility.
 *
 * Only the scrollbars and the optional edge fade are custom: this component
 * does not style, animate or virtualize the content itself.
 */
const AveScrollContainer = forwardRef<HTMLDivElement, AveScrollContainerProps>(
    function AveScrollContainer(
        {
            vertical = true,
            horizontal = true,
            scrollbar = true,
            fade = false,
            className,
            children,
            onScroll,
            ...props
        },
        ref,
    ) {
        const viewportRef = useRef<HTMLDivElement>(null);
        const contentRef = useRef<HTMLDivElement>(null);
        const rootRef = useRef<HTMLDivElement>(null);

        /** Pending animation frame of {@link scheduleMeasure}. */
        const frameRef = useRef<number | null>(null);

        /** Non-null while a slider is being dragged. */
        const dragRef = useRef<AveScrollContainerDrag | null>(null);

        const [bars, setBars] = useState<AveScrollContainerBars>({
            vertical: EMPTY_BAR,
            horizontal: EMPTY_BAR,
        });

        /**
         * Whether anything on screen consumes the measurements.
         *
         * The bars need them, and the fade needs the edge flags; with neither
         * there is no reason to keep observers or scroll listeners around, and
         * doing so would only burn layout reads on every mutation.
         */
        const needsMeasurement = scrollbar || fade;

        /** Re-reads the viewport and refreshes both bars. */
        const measure = useCallback(() => {
            const viewport = viewportRef.current;
            if (viewport === null) return;

            const next: AveScrollContainerBars = {
                vertical: measureBar(
                    viewport.scrollHeight,
                    viewport.clientHeight,
                    viewport.scrollTop,
                ),
                horizontal: measureBar(
                    viewport.scrollWidth,
                    viewport.clientWidth,
                    viewport.scrollLeft,
                ),
            };

            // Returning the previous object makes React bail out, so mutations that
            // did not change the scroll extent do not re-render the content.
            setBars((previous) => (barsEqual(previous, next) ? previous : next));
        }, []);

        /**
         * Coalesces observer callbacks into one measurement per frame.
         *
         * A mutation or resize burst (a virtualized list replacing rows, a height
         * transition) arrives as many callbacks; measuring each one would force a
         * layout per callback, and the intermediate values are never painted.
         */
        const scheduleMeasure = useCallback(() => {
            if (frameRef.current !== null) return;

            frameRef.current = requestAnimationFrame(() => {
                frameRef.current = null;
                measure();
            });
        }, [measure]);

        // The real scrolling happens on the viewport, so the caller's `onScroll`
        // belongs there too; the root would never emit it.
        const handleScroll = useCallback(
            (event: React.UIEvent<HTMLDivElement>) => {
                onScroll?.(event);
                if (needsMeasurement) measure();
            },
            [measure, needsMeasurement, onScroll],
        );

        // Three signals, because a scroll container can grow in ways its own box does not
        // show:
        // - ResizeObserver: the viewport resizes, or the content box itself changes.
        // - MutationObserver: the content node staying the same size while a child
        //   grows (e.g. a sizer with an inline height, like a virtualized list) or
        //   text is replaced.
        // - `load` in the capture phase: async media changes the scroll extent
        //   without resizing the wrapper.
        useEffect(() => {
            if (!needsMeasurement) return;

            const viewport = viewportRef.current;
            const content = contentRef.current;
            if (viewport === null || content === null) return;

            measure();

            const resizeObserver = new ResizeObserver(scheduleMeasure);
            resizeObserver.observe(viewport);
            resizeObserver.observe(content);

            const mutationObserver = new MutationObserver(scheduleMeasure);
            mutationObserver.observe(content, {
                attributes: true,
                attributeFilter: ["class", "style"],
                characterData: true,
                childList: true,
                subtree: true,
            });

            content.addEventListener("load", scheduleMeasure, true);

            return () => {
                resizeObserver.disconnect();
                mutationObserver.disconnect();
                content.removeEventListener("load", scheduleMeasure, true);

                if (frameRef.current !== null) {
                    cancelAnimationFrame(frameRef.current);
                    frameRef.current = null;
                }
            };
        }, [measure, needsMeasurement, scheduleMeasure]);

        // A drag that outlives the component would otherwise leave selection off.
        useEffect(() => {
            return () => {
                document.body.style.userSelect = "";
            };
        }, []);

        /**
         * Whether wheel gestures need replaying on the viewport.
         *
         * Two cases need it: a bar is a sibling of the viewport, so a wheel over
         * a track has to be forwarded, and horizontal gestures (Shift + wheel,
         * or a horizontal-only container) are not portable across platforms. With
         * no bars and no horizontal axis there is nothing to replay, so the
         * listener is not attached at all.
         */
        const routesWheel = scrollbar || horizontal;

        /**
         * Routes wheel gestures to the axis the user means.
         *
         * The browser only scrolls the axis a delta points at, so a wheel cannot
         * move a container whose vertical scrolling is off, and Shift + wheel is
         * not portable across platforms. Handling it here also covers the bars,
         * which are siblings of the viewport and would otherwise swallow the
         * gesture.
         *
         * A wheel over a nested container is left to that container: gestures
         * travel from the deepest scroll area outwards, and an outer container
         * must not redirect a gesture its inner list still needs.
         *
         * The listener is native and non-passive on purpose: React's `onWheel` is
         * registered passively, so it could not stop the browser from also
         * applying the gesture natively.
         */
        useEffect(() => {
            if (!routesWheel) return;

            const root = rootRef.current;
            if (root === null) return;

            const handleWheel = (event: WheelEvent) => {
                // A nested container's handler sits deeper in the tree, so it has
                // already run and consumed the gesture when it acted on it.
                if (event.defaultPrevented) return;

                const viewport = viewportRef.current;
                if (viewport === null || event.ctrlKey) return;

                // The innermost scroll container under the pointer owns the
                // gesture. Without this check a horizontal-only container
                // redirects every vertical wheel of content nested inside it onto
                // its own horizontal axis, so a nested vertical list never scrolls
                // and only its slider (which writes `scrollTop` directly) works.
                // A viewport found *inside* this one marks a nested container; an
                // outer container's viewport (the wheel is over this container's
                // own bar) leaves the gesture here.
                const target = event.target;
                if (target instanceof Element) {
                    const nestedViewport = target.closest(VIEWPORT_SELECTOR);
                    if (
                        nestedViewport !== null &&
                        nestedViewport !== viewport &&
                        viewport.contains(nestedViewport)
                    ) {
                        return;
                    }
                }

                // Delta modes: 0 pixels, 1 lines, 2 pages.
                const unit = (size: number) =>
                    event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size : 1;

                // With vertical scrolling off, any wheel is a horizontal gesture;
                // with it on, Shift turns the wheel into one.
                if (horizontal && (!vertical || event.shiftKey)) {
                    if (viewport.scrollWidth <= viewport.clientWidth) return;

                    // A horizontal delta wins when there is one; otherwise the
                    // vertical delta is redirected onto the horizontal axis.
                    const delta =
                        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
                            ? event.deltaX
                            : event.deltaY;
                    if (delta === 0) return;

                    event.preventDefault();
                    viewport.scrollLeft += delta * unit(viewport.clientWidth);
                    return;
                }

                // A wheel over a bar has no scrollable ancestor to act on, so the
                // vertical delta is applied to the viewport the bar mirrors.
                if (!vertical || !(target instanceof Element)) return;
                if (target.closest(TRACK_SELECTOR) === null) return;

                event.preventDefault();
                viewport.scrollTop += event.deltaY * unit(viewport.clientHeight);
            };

            root.addEventListener("wheel", handleWheel, { passive: false });

            return () => root.removeEventListener("wheel", handleWheel);
        }, [horizontal, routesWheel, vertical]);

        /** Keeps the internal viewport ref and the caller's ref in sync. */
        const setViewportRef = useCallback(
            (node: HTMLDivElement | null) => {
                viewportRef.current = node;

                if (typeof ref === "function") ref(node);
                else if (ref !== null) ref.current = node;
            },
            [ref],
        );

        const startDrag = useCallback(
            (axis: AveScrollContainerAxis, event: React.PointerEvent<HTMLDivElement>) => {
                const viewport = viewportRef.current;
                if (viewport === null) return;

                const bar = bars[axis];
                if (!bar.scrollable) return;

                const clientSize =
                    axis === "vertical" ? viewport.clientHeight : viewport.clientWidth;
                const scrollSize =
                    axis === "vertical" ? viewport.scrollHeight : viewport.scrollWidth;

                const scrollRange = scrollSize - clientSize;
                // The slider may be at the length floor instead of proportional, so
                // its travel range comes from the measured size, not the ratio.
                const offsetRange = clientSize - bar.size;
                if (scrollRange <= 0 || offsetRange <= 0) return;

                // Stops the drag from also starting a text selection in the content.
                event.preventDefault();

                dragRef.current = {
                    axis,
                    startPointer: axis === "vertical" ? event.clientY : event.clientX,
                    startScroll: axis === "vertical" ? viewport.scrollTop : viewport.scrollLeft,
                    scrollRange,
                    offsetRange,
                };

                // Capture keeps pointermove/pointerup on the slider even when the
                // pointer leaves it, so dragging does not need document listeners.
                event.currentTarget.setPointerCapture(event.pointerId);

                document.body.style.userSelect = "none";
            },
            [bars],
        );

        const moveDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
            const drag = dragRef.current;
            const viewport = viewportRef.current;
            if (drag === null || viewport === null) return;

            const pointer = drag.axis === "vertical" ? event.clientY : event.clientX;
            const scrollDelta =
                ((pointer - drag.startPointer) / drag.offsetRange) * drag.scrollRange;

            if (drag.axis === "vertical") viewport.scrollTop = drag.startScroll + scrollDelta;
            else viewport.scrollLeft = drag.startScroll + scrollDelta;
        }, []);

        const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
            if (dragRef.current === null) return;

            dragRef.current = null;
            document.body.style.userSelect = "";

            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
            }
        }, []);

        /**
         * Scrolls the viewport so the slider centers on a click along the track.
         *
         * A click on the slider bubbles here too, but it belongs to `startDrag`:
         * the target check keeps dragging the thumb from also jumping the content.
         */
        const jumpToTrackPosition = useCallback(
            (axis: AveScrollContainerAxis, event: React.PointerEvent<HTMLDivElement>) => {
                const viewport = viewportRef.current;
                if (viewport === null || event.button !== 0) return;
                if (event.target !== event.currentTarget) return;

                const bar = bars[axis];
                if (!bar.scrollable) return;

                const track = event.currentTarget;
                const rect = track.getBoundingClientRect();
                const trackSize = axis === "vertical" ? rect.height : rect.width;
                const pointer =
                    axis === "vertical" ? event.clientY - rect.top : event.clientX - rect.left;

                // The slider travels over the track minus its own length; the scroll
                // range is the content that overflows the viewport. Both ends clamp,
                // so a click outside the rail (or on its caps) cannot over-scroll.
                const thumbRange = trackSize - bar.size;
                const scrollRange =
                    axis === "vertical"
                        ? viewport.scrollHeight - viewport.clientHeight
                        : viewport.scrollWidth - viewport.clientWidth;
                if (thumbRange <= 0 || scrollRange <= 0) return;

                const thumbOffset = Math.min(Math.max(pointer - bar.size / 2, 0), thumbRange);
                const scrollOffset = (thumbOffset / thumbRange) * scrollRange;

                // Stops the click from also starting a selection in the content.
                event.preventDefault();

                // Let the browser animate the jump: it owns the easing and can be
                // interrupted by a wheel, a new click or a drag, and the slider
                // follows through the ordinary scroll events. Dragging the thumb
                // keeps writing `scrollTop` directly, so it stays immediate.
                const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";

                if (axis === "vertical") viewport.scrollTo({ top: scrollOffset, behavior });
                else viewport.scrollTo({ left: scrollOffset, behavior });
            },
            [bars],
        );

        // A side fades only where content is actually hidden beyond it: at the
        // very top nothing is cut off above, so the top stays sharp, and the
        // same holds for every other side. The active sides are handed to CSS
        // as one space-separated list, matched with `[data-fade~="top"]`.
        const fadeSides = [
            fade && vertical && bars.vertical.scrollable && !bars.vertical.atStart && "top",
            fade && vertical && bars.vertical.scrollable && !bars.vertical.atEnd && "bottom",
            fade && horizontal && bars.horizontal.scrollable && !bars.horizontal.atStart && "left",
            fade && horizontal && bars.horizontal.scrollable && !bars.horizontal.atEnd && "right",
        ]
            .filter(Boolean)
            .join(" ");

        return (
            <div
                {...props}
                ref={rootRef}
                className={combinedClassName("ave-scroll-container", className)}
                data-vertical={String(vertical)}
                data-horizontal={String(horizontal)}
                data-fade={fadeSides || undefined}
            >
                <div
                    className={"ave-scroll-container__viewport"}
                    ref={setViewportRef}
                    onScroll={handleScroll}
                >
                    <div className={"ave-scroll-container__content"} ref={contentRef}>
                        {children}
                    </div>
                </div>
                {scrollbar && vertical && bars.vertical.scrollable ? (
                    <div
                        className={
                            "ave-scroll-container__track ave-scroll-container__track--vertical"
                        }
                        aria-hidden={"true"}
                        onPointerDown={(event) => jumpToTrackPosition("vertical", event)}
                    >
                        <div
                            className={"ave-scroll-container__slider"}
                            style={{
                                height: bars.vertical.size,
                                transform: `translateY(${bars.vertical.offset}px)`,
                            }}
                            onPointerDown={(event) => startDrag("vertical", event)}
                            onPointerMove={moveDrag}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                        />
                    </div>
                ) : null}
                {scrollbar && horizontal && bars.horizontal.scrollable ? (
                    <div
                        className={
                            "ave-scroll-container__track ave-scroll-container__track--horizontal"
                        }
                        aria-hidden={"true"}
                        onPointerDown={(event) => jumpToTrackPosition("horizontal", event)}
                    >
                        <div
                            className={"ave-scroll-container__slider"}
                            style={{
                                width: bars.horizontal.size,
                                transform: `translateX(${bars.horizontal.offset}px)`,
                            }}
                            onPointerDown={(event) => startDrag("horizontal", event)}
                            onPointerMove={moveDrag}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                        />
                    </div>
                ) : null}
            </div>
        );
    },
);

export default AveScrollContainer;
