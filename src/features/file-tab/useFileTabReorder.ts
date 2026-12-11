/**
 * Reordering the tabs of {@link AveFileTabBar} on pointer events.
 *
 * The bar is a flex row, so the browser already knows how wide every tab is and
 * where it sits. The drag therefore never measures a tab to reserve space for it:
 *
 * 1. a press becomes a drag once the pointer travels {@link DRAG_THRESHOLD}
 *    pixels, so a plain click still selects the tab;
 * 2. the dragged tab loses its slot — it leaves the flow and a copy of it
 *    follows the pointer — so the rest of the bar closes up;
 * 3. the pointer names a slot between two tabs, and only after resting there for
 *    {@link MAKE_ROOM_DELAY} milliseconds does the tab take that slot back:
 *    it is rendered there invisible, which is exactly the layout the drop will
 *    produce;
 * 4. every tab that moved because of 2 or 3 is animated from where it was drawn
 *    to where it is now (the FLIP technique), so the slots change with
 *    `--duration-fast` instead of jumping;
 * 5. releasing commits the slot through `onMove`, where the bar reorders the
 *    store — the layout is already the final one, so nothing moves again.
 *
 * Slots are frozen when the drag starts, in the list's own (scroll-free)
 * coordinates. Reading the live layout instead would feed the animation back
 * into itself: the tab the pointer is over moves away from the pointer as soon
 * as it makes room, which would move the slot, which would move the tab again.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

/** Pointer travel, in CSS pixels, that turns a press into a drag. */
const DRAG_THRESHOLD = 4;

/**
 * Milliseconds the pointer has to rest on a slot before the bar makes room.
 *
 * Long enough that passing over a tab on the way somewhere else does not
 * rearrange the bar, short enough that a deliberate drop does not feel stuck.
 */
const MAKE_ROOM_DELAY = 300;

/**
 * How long after a drop a click is still treated as the drag's tail, in
 * milliseconds. The click always follows the release immediately; the window
 * only exists so a stale guard cannot eat an unrelated click.
 */
const CLICK_GRACE = 500;

/**
 * How far above or below the bar, in CSS pixels, the pointer may still be and
 * count as over it. A drag that leaves the bar names no slot, so the tab keeps
 * the place it has instead of falling to the end of the list.
 */
const DROP_SLACK = 32;

/** Marks one tab's element; also how the drag finds the tabs it moves. */
const ITEM_SELECTOR = "[data-file-tab-id]";

/** One place between two tabs a tab can be dropped into. */
type Slot = {
    /** Tab the slot belongs to. */
    id: string;

    /** Left edge, in the list's own coordinates (the scroll is taken out). */
    left: number;

    /** Border-box width of the tab. */
    width: number;
};

/** A press that may still become a drag. */
type Press = {
    /** Tab under the press. */
    id: string;

    /** Pointer that is down; the drag captures it. */
    pointerId: number;

    /** Where the press started, in client coordinates. */
    x: number;
    y: number;

    /** Where inside the tab the press landed, so the moving copy stays under it. */
    grabX: number;
    grabY: number;
};

type FileTabReorderOptions = {
    /** The scrolling element of the tab list. */
    listRef: RefObject<HTMLDivElement | null>;

    /** Reorders the open tabs; the index counts the tabs other than the moved one. */
    onMove: (id: string, index: number) => void;

    /** The copy of the dragged tab that follows the pointer. */
    ghostRef: RefObject<HTMLDivElement | null>;
};

type FileTabReorder = {
    /** Tab being dragged, or `null` when none is. */
    draggingId: string | null;

    /** Slot the dragged tab occupies, or `null` while it has no slot. */
    gapIndex: number | null;

    /** Tab that was just dropped and is settling back to level, if any. */
    landedId: string | null;

    /** Records a press on a tab; the drag starts once it travels far enough. */
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
};

/**
 * The left edge of `element` in the list's own coordinates.
 *
 * Taking the scroll out is what keeps the two measurements of a slot
 * comparable: the bar may scroll while tabs are hidden and shown again.
 */
function contentLeft(viewport: HTMLDivElement, element: Element): number {
    return (
        element.getBoundingClientRect().left -
        viewport.getBoundingClientRect().left +
        viewport.scrollLeft
    );
}

/**
 * Turns presses on tabs into a reordering drag.
 *
 * @returns the drag state the bar renders, and the handler for its tabs.
 */
export function useFileTabReorder({
    listRef,
    onMove,
    ghostRef,
}: FileTabReorderOptions): FileTabReorder {
    // The window listeners are bound once, so the current callback is read
    // through a ref instead of resubscribing them on every render.
    const onMoveRef = useRef(onMove);
    onMoveRef.current = onMove;

    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [gapIndex, setGapIndex] = useState<number | null>(null);
    /**
     * The tab that has just landed. It paints leaning for a frame or two, then
     * `landedId` is released and the tab straightens out in place — the tilt
     * the copy carried is handed over instead of fading out with it.
     */
    const [landedId, setLandedId] = useState<string | null>(null);

    /** The state above, for the listeners that were bound before it changed. */
    const dragging = useRef<string | null>(null);
    const gap = useRef<number | null>(null);

    /** Press that may still become a drag; `null` once it is decided. */
    const press = useRef<Press | null>(null);

    /** Slots frozen when the drag starts, in the order they are drawn. */
    const slots = useRef<Slot[]>([]);

    /** Slot the pointer is over, and the timer that would take it. */
    const candidate = useRef<number | null>(null);
    const dwell = useRef(0);

    /** Latest pointer position, read by the copy's frame loop. */
    const point = useRef({ x: 0, y: 0 });

    /** Where inside the dragged tab the pointer grabbed it. */
    const grab = useRef({ x: 0, y: 0 });

    /** Pending frame of the copy's loop, `0` when it is not running. */
    const frame = useRef(0);

    /** Left edges from before a layout change, replayed as a transition. */
    const pending = useRef<Map<string, number> | null>(null);

    /** Whether the next layout effect should also freeze the slots. */
    const freeze = useRef(false);

    /** Pointer captured by the drag, `null` when none is. */
    const captured = useRef<number | null>(null);

    /** Hosts the copy's loop so a frame can queue the next one without a stale closure. */
    const tick = useRef<() => void>(() => {});

    /** Left edges of the tabs that are mounted, keyed by id. */
    const snapshot = useCallback(() => {
        const viewport = listRef.current;

        if (viewport === null) {
            pending.current = null;
            return;
        }

        const positions = new Map<string, number>();

        for (const element of viewport.querySelectorAll<HTMLElement>(ITEM_SELECTOR)) {
            const id = element.dataset.fileTabId;

            if (id === void 0) continue;

            positions.set(id, contentLeft(viewport, element));
        }

        pending.current = positions;
    }, [listRef]);

    /** Records the places the tabs sit at, before the dragged one takes a slot. */
    const freezeSlots = useCallback(() => {
        const viewport = listRef.current;

        if (viewport === null) {
            slots.current = [];
            return;
        }

        const measured: Slot[] = [];

        for (const element of viewport.querySelectorAll<HTMLElement>(ITEM_SELECTOR)) {
            const id = element.dataset.fileTabId;

            // The dragged tab is not in the flow while it is dragged, so it is
            // not one of the places the pointer can name.
            if (id === void 0 || id === dragging.current) continue;

            measured.push({
                id,
                left: contentLeft(viewport, element),
                width: element.getBoundingClientRect().width,
            });
        }

        slots.current = measured;
    }, [listRef]);

    /**
     * The slot a pointer at `clientX` names.
     *
     * Every tab is split down the middle: the left half means "before this
     * tab", the right half "after it". The exact middle counts as the left
     * half, so a pointer that lands on it still has a defined answer.
     */
    const slotAt = useCallback(
        (clientX: number): number => {
            const viewport = listRef.current;

            if (viewport === null) return 0;

            const x = clientX - viewport.getBoundingClientRect().left + viewport.scrollLeft;

            const list = slots.current;

            for (let index = 0; index < list.length; index += 1) {
                const slot = list[index];

                if (x <= slot.left + slot.width / 2) return index;
            }

            return list.length;
        },
        [listRef],
    );

    // Every render may have changed the layout — the tab leaving the flow, and
    // each slot it takes — so this runs after all of them and replays whatever
    // the last change moved.
    useLayoutEffect(() => {
        if (freeze.current) {
            freeze.current = false;
            freezeSlots();

            // The places only exist once the tab is out of the flow, so the slot
            // the press started on is named here rather than in `begin`. Naming it
            // keeps an unmoved pointer from opening a slot: only a different one
            // counts as being over another tab.
            if (dragging.current !== null) {
                candidate.current = slotAt(point.current.x);
            }
        }

        const first = pending.current;
        pending.current = null;

        // Place the copy before this frame is drawn, so it never shows up in a
        // corner for a frame while the loop waits for its first callback.
        const ghost = ghostRef.current;

        if (ghost !== null && dragging.current !== null) {
            // Only the position is written here; the tilt lives in the
            // stylesheet so its transition survives this loop.
            ghost.style.translate = `${point.current.x - grab.current.x}px ${
                point.current.y - grab.current.y
            }px`;
        }

        if (first === null) return;

        const viewport = listRef.current;

        if (viewport === null) return;

        const moved: Array<{ element: HTMLElement; delta: number }> = [];

        for (const element of viewport.querySelectorAll<HTMLElement>(ITEM_SELECTOR)) {
            const id = element.dataset.fileTabId;

            if (id === void 0 || id === dragging.current) continue;

            const before = first.get(id);

            if (before === void 0) continue;

            const delta = before - contentLeft(viewport, element);

            if (delta !== 0) moved.push({ element, delta });
        }

        if (moved.length === 0) return;

        // Put every tab back where it was drawn a moment ago, read the layout
        // so the browser commits to it, then let go: the transition the items
        // carry animates them into the layout that is already in place.
        for (const { element, delta } of moved) {
            element.style.transition = "none";
            element.style.transform = `translateX(${delta}px)`;
        }

        void viewport.offsetWidth;

        for (const { element } of moved) {
            element.style.transition = "";
            element.style.transform = "";
        }
    });

    const stopGhost = useCallback(() => {
        if (frame.current === 0) return;

        cancelAnimationFrame(frame.current);
        frame.current = 0;
    }, []);

    /** Keeps the copy of the dragged tab under the pointer. */
    const startGhost = useCallback(() => {
        if (frame.current !== 0) return;

        tick.current = () => {
            frame.current = 0;

            const ghost = ghostRef.current;

            if (dragging.current === null || ghost === null) return;

            frame.current = requestAnimationFrame(() => tick.current());
            // Only the position is written here; the tilt lives in the
            // stylesheet so its transition survives this loop.
            ghost.style.translate = `${point.current.x - grab.current.x}px ${
                point.current.y - grab.current.y
            }px`;
        };

        frame.current = requestAnimationFrame(() => tick.current());
    }, [ghostRef]);

    const stopDwell = useCallback(() => {
        if (dwell.current === 0) return;

        window.clearTimeout(dwell.current);
        dwell.current = 0;
    }, []);

    /** Gives the dragged tab a slot, animating the tabs it displaces. */
    const openSlot = useCallback(
        (index: number) => {
            snapshot();
            gap.current = index;
            setGapIndex(index);
        },
        [snapshot],
    );

    const releaseCapture = useCallback(() => {
        const pointerId = captured.current;
        captured.current = null;

        if (pointerId === null) return;

        if (document.documentElement.hasPointerCapture(pointerId)) {
            document.documentElement.releasePointerCapture(pointerId);
        }
    }, []);

    /**
     * Eats the click that trails a drag.
     *
     * Releasing over a tab would otherwise select it: the press and the release
     * land on different tabs, but the bar's items answer the click, not the
     * press.
     */
    const swallowClick = useCallback(() => {
        const swallow = (event: Event) => {
            event.stopPropagation();
            event.preventDefault();
        };

        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(
            () => window.removeEventListener("click", swallow, { capture: true }),
            CLICK_GRACE,
        );
    }, []);

    /** Ends the drag, either by dropping the tab into its slot or by letting go of it. */
    const finish = useCallback(
        (commit: boolean) => {
            const id = dragging.current;

            if (id === null) return;

            const index = gap.current;

            stopDwell();
            stopGhost();
            releaseCapture();

            // The bar is about to lose its slot or take a new one, so animate
            // the tabs back to a plain list in both cases.
            snapshot();

            dragging.current = null;
            gap.current = null;
            candidate.current = null;
            setDraggingId(null);
            setGapIndex(null);
            setLandedId(id);

            // Let the tab paint leaning first; the release then animates the
            // straightening instead of the copy lingering over the bar.
            requestAnimationFrame(() => {
                requestAnimationFrame(() => setLandedId(null));
            });

            if (commit && index !== null) onMoveRef.current(id, index);

            swallowClick();
        },
        [releaseCapture, snapshot, stopDwell, stopGhost, swallowClick],
    );

    /** Promotes the press to a drag: the tab leaves the flow and a copy follows the pointer. */
    const begin = useCallback(
        (started: Press) => {
            const viewport = listRef.current;

            // A bar with one tab has nothing to reorder.
            if (viewport === null || viewport.querySelectorAll(ITEM_SELECTOR).length < 2) {
                press.current = null;
                return;
            }

            dragging.current = started.id;
            grab.current = { x: started.grabX, y: started.grabY };
            point.current = { x: started.x, y: started.y };

            // The press itself is not a slot: until the pointer names another
            // one, the bar stays the way it looks with the tab taken out. The
            // slot under the press is named once the places are measured.
            candidate.current = null;

            snapshot();
            freeze.current = true;
            setDraggingId(started.id);
            startGhost();

            try {
                document.documentElement.setPointerCapture(started.pointerId);
                captured.current = started.pointerId;
            } catch {
                // Capture only widens where the drag can follow the pointer to;
                // without it the window listeners still see every move.
                captured.current = null;
            }
        },
        [listRef, snapshot, startGhost],
    );

    const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || dragging.current !== null) return;

        const target = event.target;

        if (!(target instanceof Element)) return;

        // The close button has its own press; a drag must not start on it.
        if (target.closest(".ave-button") !== null) return;

        const item = target.closest<HTMLElement>(ITEM_SELECTOR);
        const id = item?.dataset.fileTabId;

        if (item === null || id === void 0) return;

        const bounds = item.getBoundingClientRect();

        press.current = {
            id,
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            grabX: event.clientX - bounds.left,
            grabY: event.clientY - bounds.top,
        };
    }, []);

    useEffect(() => {
        const handleMove = (event: PointerEvent) => {
            // A release outside the window can go unseen; a move without the
            // button held means the drag is over.
            if (event.buttons === 0) {
                press.current = null;

                if (dragging.current !== null) finish(true);

                return;
            }

            const started = press.current;

            if (started !== null && dragging.current === null) {
                if (
                    Math.hypot(event.clientX - started.x, event.clientY - started.y) <
                    DRAG_THRESHOLD
                ) {
                    return;
                }

                press.current = null;
                begin(started);
            }

            if (dragging.current === null) return;

            point.current = { x: event.clientX, y: event.clientY };

            // Leaving the bar upwards or downwards names no slot: the tab keeps
            // the one it has instead of jumping to the end of the list.
            const bar = listRef.current?.getBoundingClientRect();

            if (
                bar !== void 0 &&
                (event.clientY < bar.top - DROP_SLACK || event.clientY > bar.bottom + DROP_SLACK)
            ) {
                return;
            }

            const index = slotAt(event.clientX);

            if (index === candidate.current) return;

            candidate.current = index;
            stopDwell();

            // Moving on is only a proposal: the tab keeps its slot until the
            // pointer has rested on the new one long enough to mean it.
            dwell.current = window.setTimeout(() => {
                dwell.current = 0;

                if (dragging.current === null) return;

                openSlot(index);
            }, MAKE_ROOM_DELAY);
        };

        const handleUp = () => {
            press.current = null;

            if (dragging.current === null) return;

            finish(true);
        };

        const handleCancel = () => {
            press.current = null;

            if (dragging.current === null) return;

            finish(false);
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || dragging.current === null) return;

            finish(false);
        };

        window.addEventListener("pointermove", handleMove);
        window.addEventListener("pointerup", handleUp);
        window.addEventListener("pointercancel", handleCancel);
        window.addEventListener("blur", handleCancel);
        window.addEventListener("keydown", handleKeyDown);

        return () => {
            window.removeEventListener("pointermove", handleMove);
            window.removeEventListener("pointerup", handleUp);
            window.removeEventListener("pointercancel", handleCancel);
            window.removeEventListener("blur", handleCancel);
            window.removeEventListener("keydown", handleKeyDown);

            // Unmounting mid-drag must not leave the ghost loop or the dwell
            // timer running against a component that no longer exists.
            stopDwell();
            stopGhost();
            dragging.current = null;
        };
    }, [begin, finish, listRef, openSlot, slotAt, stopDwell, stopGhost]);

    return { draggingId, gapIndex, landedId, onPointerDown };
}
