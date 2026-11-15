/**
 * The file list's drag and drop, in both directions.
 *
 * Windows gives an application one drop target per window: either the shell's
 * (native, file paths in and out) or the webview's own HTML5 one. They cannot
 * both be registered, and the list needs the native side — files dragged in
 * from Explorer, and entries dragged out to it — so the list's internal drag is
 * implemented here on pointer events instead of `dragstart`/`drop`.
 *
 * That replacement is deliberately small: the same `useDragStore` is written,
 * so every row keeps the `data-dragging` / `data-drop-target` attributes it
 * already had, and all the styling stays where it is.
 *
 * The three phases:
 *
 * 1. a press on a row becomes a drag once the pointer travels {@link
 *    DRAG_THRESHOLD} pixels, so a plain click still opens the entry;
 * 2. inside the window the pointer stream owns the drag: the row under the
 *    pointer is highlighted and dropping performs a move;
 * 3. the moment the pointer leaves the window the shell takes over — only its
 *    own drag loop can carry the entry to another application.
 *
 * A native drag that ends inside the list again comes back as a `drop` event
 * from the webview, which is why the two phases share the hit testing in
 * `./dropTarget.ts`.
 */

import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { DragDropEvent } from "@tauri-apps/api/webview";
import { useDragStore } from "@/stores/drag.ts";
import { log } from "@/log/log.ts";
import { canMoveEntry } from "./pathUtils.ts";
import { destinationOf, dropTargetAt } from "./dropTarget.ts";

/**
 * The screen's usable rectangle, in the CSS pixels window coordinates use.
 *
 * `availLeft` / `availTop` are part of CSSOM View but missing from TypeScript's
 * DOM lib; chromium has them, and without them a window on a secondary monitor
 * would look like it starts at the primary one's origin.
 */
function screenBounds(): { left: number; top: number; width: number; height: number } {
    const screen = window.screen as Screen & { availLeft?: number; availTop?: number };

    return {
        left: screen.availLeft ?? 0,
        top: screen.availTop ?? 0,
        width: screen.availWidth,
        height: screen.availHeight,
    };
}

/**
 * Whether a pointer at `x`/`y` has left the window, or has run out of screen.
 *
 * The drag only becomes the shell's once the pointer is outside: the shell needs
 * a position to start from, and inside the list the pointer drag is the cheaper
 * path. The window's border is not always a place the pointer can cross, though:
 * a maximized window ends where the screen does, and a window flush against a
 * screen edge has the screen edge along its own. Reaching that edge is as far as
 * the drag can go, so it counts as leaving — otherwise the entry could never be
 * dragged out of a maximized window.
 */
function leavesWindow(x: number, y: number): boolean {
    const { innerWidth, innerHeight, screenX, screenY } = window;

    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return true;

    const screen = screenBounds();
    // One pixel of slack: the last coordinate inside a border is width - 1.
    const slack = 1;

    const atLeftEdge = x <= 0 && screenX <= screen.left + slack;
    const atTopEdge = y <= 0 && screenY <= screen.top + slack;
    const atRightEdge =
        x >= innerWidth - slack && screenX + innerWidth >= screen.left + screen.width - slack;
    const atBottomEdge =
        y >= innerHeight - slack && screenY + innerHeight >= screen.top + screen.height - slack;

    return atLeftEdge || atTopEdge || atRightEdge || atBottomEdge;
}

/** Pointer travel, in CSS pixels, that turns a press into a drag. */
const DRAG_THRESHOLD = 4;

/** Height of the band at the list's top and bottom that scrolls it. */
const EDGE_SCROLL_SIZE = 24;

/** Pixels scrolled per frame at the far edge of that band. */
const EDGE_SCROLL_STEP = 12;

/**
 * How long after a drop a click is still treated as the drag's tail, in
 * milliseconds. The click always follows the release immediately; the window
 * only exists so a stale guard cannot eat an unrelated click.
 */
const CLICK_GRACE = 500;

type FileDragOptions = {
    /** The scrolling element of the list, used for edge scrolling. */
    scrollRef: RefObject<HTMLDivElement | null>;

    /** Absolute path of the workspace root, or `null` without a workspace. */
    rootPath: string | null;

    /** Moves an entry into another folder, as the list already does for drops. */
    onMove: (source: string, destination: string) => void;

    /** Copies entries dropped from outside into `destination`. */
    onPaste: (destination: string, paths: string[]) => void;

    /**
     * Starts the native drag for `path` and resolves once it is over.
     *
     * Called at most once per drag, when the pointer leaves the window; the
     * list owns the IPC call and its error reporting so this hook stays free of
     * toasts.
     */
    onDragOut: (path: string) => Promise<void>;
};

/**
 * Turns row presses into drags, and forwards the shell's drops to the list.
 *
 * @returns `onPointerDown`, to be attached to the surface the rows live on.
 */
export function useFileDrag({ scrollRef, rootPath, onMove, onPaste, onDragOut }: FileDragOptions): {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
} {
    // The window listeners are bound once, so the current props are read through
    // refs instead of resubscribing them on every render.
    const rootPathRef = useRef(rootPath);
    rootPathRef.current = rootPath;

    const onMoveRef = useRef(onMove);
    onMoveRef.current = onMove;

    const onPasteRef = useRef(onPaste);
    onPasteRef.current = onPaste;

    const onDragOutRef = useRef(onDragOut);
    onDragOutRef.current = onDragOut;

    /** Press that may still become a drag; `null` once it is decided. */
    const press = useRef<{ path: string; folder: boolean; x: number; y: number } | null>(null);

    /** Whether the list is currently dragging on pointer events. */
    const dragging = useRef(false);

    /** Latest pointer position in CSS pixels, read by the frame loop. */
    const point = useRef({ x: 0, y: 0 });

    /** Path handed to the native drag; the shell owns the pointer until it ends. */
    const nativeDrag = useRef<string | null>(null);

    /** Pointer currently captured by this hook, `null` when none is. */
    const captured = useRef<number | null>(null);

    /** Pending frame of the drag loop, `0` when it is not running. */
    const frame = useRef(0);

    /** Timestamp of the last drop, see {@link CLICK_GRACE}. */
    const droppedAt = useRef(0);

    /** Hosts the loop so a frame can queue the next one without a stale closure. */
    const tick = useRef<() => void>(() => {});

    const stopFrame = useCallback(() => {
        if (frame.current === 0) return;

        cancelAnimationFrame(frame.current);
        frame.current = 0;
    }, []);

    /**
     * Gives the pointer back to the window.
     *
     * The capture is what keeps the coordinates coming once the pointer is
     * outside, but it has to be released before the shell takes the mouse: a
     * window that still captures would fight the drag loop's own capture.
     */
    const releaseCapture = useCallback(() => {
        const pointerId = captured.current;
        captured.current = null;

        if (pointerId === null) return;

        if (document.documentElement.hasPointerCapture(pointerId)) {
            document.documentElement.releasePointerCapture(pointerId);
        }
    }, []);

    /** Highlights the row under the pointer, if it would accept the entry. */
    const hoverPoint = useCallback(() => {
        const source = useDragStore.getState().draggingPath;

        if (source === null) return;

        const target = dropTargetAt(point.current.x, point.current.y);
        const destination = target === null ? null : destinationOf(target, rootPathRef.current);

        if (target === null || destination === null || !canMoveEntry(source, destination)) {
            if (useDragStore.getState().target !== null) useDragStore.getState().hover(null);
            return;
        }

        // The root is `path: null` in the store, which is exactly the blank
        // area's target.
        const path = target.kind === "root" ? null : target.path;
        const current = useDragStore.getState().target;

        if (current === null || current.path !== path) useDragStore.getState().hover({ path });
    }, []);

    /**
     * Scrolls the list while the pointer is near its top or bottom edge.
     *
     * A drag often has to reach a row that is not rendered yet, and the pointer
     * cannot scroll by itself: the speed grows as the pointer gets closer to the
     * edge, so a slow pass near the middle of the band does not overshoot.
     */
    const autoScroll = useCallback(() => {
        const list = scrollRef.current;

        if (list === null) return;

        const bounds = list.getBoundingClientRect();
        const { y } = point.current;
        const topEdge = bounds.top + EDGE_SCROLL_SIZE;
        const bottomEdge = bounds.bottom - EDGE_SCROLL_SIZE;

        if (y < topEdge) {
            const intensity = Math.min((topEdge - y) / EDGE_SCROLL_SIZE, 1);
            list.scrollTop -= Math.ceil(EDGE_SCROLL_STEP * intensity);
            return;
        }

        if (y > bottomEdge) {
            const intensity = Math.min((y - bottomEdge) / EDGE_SCROLL_SIZE, 1);
            list.scrollTop += Math.ceil(EDGE_SCROLL_STEP * intensity);
        }
    }, [scrollRef]);

    /**
     * Runs the drag loop: hit testing and edge scrolling on every frame.
     *
     * A pointer that rests still produces no events, but the rows underneath it
     * move while the list scrolls, so the highlight has to be refreshed even
     * without input.
     */
    const startFrame = useCallback(() => {
        if (frame.current !== 0) return;

        tick.current = () => {
            frame.current = 0;

            if (!dragging.current) return;

            frame.current = requestAnimationFrame(() => tick.current());
            autoScroll();
            hoverPoint();
        };

        frame.current = requestAnimationFrame(() => tick.current());
    }, [autoScroll, hoverPoint]);

    /** Marks the next click as the tail of a drag, so it cannot open an entry. */
    const swallowClick = useCallback(() => {
        droppedAt.current = performance.now();

        window.addEventListener(
            "click",
            (event) => {
                if (performance.now() - droppedAt.current > CLICK_GRACE) return;

                // Capturing on the window runs before React's handlers on the
                // row, which are what open the file or toggle the folder.
                event.preventDefault();
                event.stopPropagation();
            },
            { capture: true, once: true },
        );
    }, []);

    /**
     * Hands the drag to the shell, once, when the pointer leaves the window.
     *
     * The pointer stream stops being ours at that point: the shell's drag loop
     * captures the mouse, so the row state is left as it is and cleared when the
     * drop result comes back.
     */
    const handOff = useCallback(() => {
        const source = useDragStore.getState().draggingPath;

        if (source === null || nativeDrag.current !== null) return;

        nativeDrag.current = source;
        dragging.current = false;
        press.current = null;
        stopFrame();

        // The shell is about to capture the mouse itself.
        releaseCapture();

        // The pointer is outside now, so whatever it last hovered is no longer
        // under it; a row lit up while the entry travels to another application
        // would be a leftover. The ghost goes with it: the shell draws the
        // cursor for this part of the drag.
        useDragStore.getState().hover(null);
        useDragStore.getState().move(null);

        void onDragOutRef
            .current(source)
            .catch((error) => {
                log.error(`Failed to drag ${source} out of the window:`, error);
            })
            .finally(() => {
                nativeDrag.current = null;
                useDragStore.getState().endDrag();
            });
    }, [releaseCapture, stopFrame]);

    const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
        // Only the primary mouse button drags: the right one opens the menu and
        // the middle one has no meaning in the list.
        if (event.button !== 0 || event.pointerType !== "mouse") return;

        const target = event.target;

        if (!(target instanceof Element)) return;

        // The inline editor owns the pointer: dragging there selects text.
        if (target.closest("input:not([readonly])") !== null) return;

        const row = target.closest<HTMLElement>(".ave-file-list__row");

        if (row === null) return;

        const path = row.getAttribute("data-key");

        // Draft rows and rows the virtualizer is unmounting carry no usable path.
        if (path === null || path.length === 0) return;
        if (row.classList.contains("ave-file-list__row--draft")) return;

        point.current = { x: event.clientX, y: event.clientY };
        press.current = {
            path,
            folder: row.getAttribute("data-folder") === "true",
            x: event.clientX,
            y: event.clientY,
        };
    }, []);

    // Pointer phase: bound to the window so a press is tracked even after the
    // row it started on is scrolled out and unmounted.
    useEffect(() => {
        function onPointerMove(event: PointerEvent) {
            point.current = { x: event.clientX, y: event.clientY };

            const started = press.current;

            if (started !== null && !dragging.current) {
                const travelled = Math.hypot(event.clientX - started.x, event.clientY - started.y);

                if (travelled < DRAG_THRESHOLD) return;

                dragging.current = true;
                press.current = null;
                useDragStore.getState().startDrag(started.path, started.folder);

                // The ghost starts under the cursor instead of at its last
                // resting place, which would be the press point.
                useDragStore.getState().move({ x: event.clientX, y: event.clientY });

                // Captured so the pointer keeps reporting coordinates once it is
                // outside the window: crossing the border is what starts the
                // native drag, and that needs a position first.
                try {
                    document.documentElement.setPointerCapture(event.pointerId);
                    captured.current = event.pointerId;
                } catch {
                    // The pointer may be gone already (a cancelled press); the
                    // drag then simply stays inside the window.
                }

                startFrame();
            }

            // No drag under way: the press either has not moved far enough or
            // was never one.
            if (!dragging.current) return;

            if (nativeDrag.current !== null) return;

            useDragStore.getState().move({ x: event.clientX, y: event.clientY });

            if (leavesWindow(event.clientX, event.clientY)) {
                handOff();
                return;
            }

            hoverPoint();
        }

        function onPointerUp(event: PointerEvent) {
            press.current = null;

            if (!dragging.current) return;

            dragging.current = false;
            stopFrame();
            releaseCapture();

            // The shell owned the drop from the moment the pointer left the
            // window; its result arrives as a native drag event instead.
            if (nativeDrag.current !== null) return;

            const source = useDragStore.getState().draggingPath;
            const target = dropTargetAt(event.clientX, event.clientY);
            const destination = target === null ? null : destinationOf(target, rootPathRef.current);

            useDragStore.getState().endDrag();

            // A drop over a row still produces a click on it, and that click
            // would open the entry — the opposite of what letting go means.
            swallowClick();

            if (source === null || destination === null) return;
            if (!canMoveEntry(source, destination)) return;

            onMoveRef.current(source, destination);
        }

        function onPointerCancel() {
            press.current = null;

            if (!dragging.current) return;

            dragging.current = false;
            stopFrame();
            releaseCapture();

            // Losing the pointer to the shell's drag loop is the hand-off, not a
            // cancelled drag: the drop result still arrives as a native event.
            if (nativeDrag.current !== null) return;

            useDragStore.getState().endDrag();
        }

        function onWindowBlur() {
            // Nothing keeps a highlight alive once the window is not active:
            // without this, a drag abandoned outside leaves a row lit up.
            if (nativeDrag.current !== null) return;

            press.current = null;

            if (!dragging.current) return;

            dragging.current = false;
            stopFrame();
            releaseCapture();
            useDragStore.getState().endDrag();
        }

        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerUp);
        window.addEventListener("pointercancel", onPointerCancel);
        window.addEventListener("blur", onWindowBlur);

        return () => {
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerup", onPointerUp);
            window.removeEventListener("pointercancel", onPointerCancel);
            window.removeEventListener("blur", onWindowBlur);

            // Unmounting mid-drag must not leave the frame loop, the pointer
            // capture or the store behind.
            if (dragging.current) {
                dragging.current = false;
                useDragStore.getState().endDrag();
            }

            stopFrame();
            releaseCapture();
        };
    }, [handOff, hoverPoint, releaseCapture, startFrame, stopFrame, swallowClick]);

    // Native phase: files dragged in from other applications, and the tail of a
    // drag that went out and came back.
    useEffect(() => {
        let unlisten: (() => void) | null = null;
        let disposed = false;

        /**
         * Converts a native position to the CSS pixels the DOM uses.
         *
         * Tauri reports window-relative *physical* pixels, while
         * `elementFromPoint` speaks CSS pixels; the two only agree at 100%.
         */
        function toViewport(position: { x: number; y: number }) {
            const ratio = window.devicePixelRatio || 1;

            return { x: position.x / ratio, y: position.y / ratio };
        }

        function onDragDrop(event: { payload: DragDropEvent }) {
            const payload = event.payload;
            const store = useDragStore.getState();

            if (payload.type === "leave") {
                if (nativeDrag.current === null) store.endDrag();
                return;
            }

            const at = toViewport(payload.position);
            const target = dropTargetAt(at.x, at.y);
            const destination = target === null ? null : destinationOf(target, rootPathRef.current);

            if (payload.type !== "drop") {
                // Preview: the row that would accept the entries lights up
                // exactly like it does for a drag inside the list, through the
                // same store and therefore the same `data-drop-target`.
                if (target === null || destination === null) {
                    if (store.target !== null) store.hover(null);
                    return;
                }

                const path = target.kind === "root" ? null : target.path;
                const current = store.target;
                if (current === null || current.path !== path) store.hover({ path });
                return;
            }

            store.endDrag();

            if (destination === null) return;

            const source = nativeDrag.current;

            if (source !== null) {
                // Our own drag came back inside the window: dropping it is a
                // move within the workspace, like a drop that never left.
                if (canMoveEntry(source, destination)) onMoveRef.current(source, destination);
                return;
            }

            if (payload.paths.length === 0) return;

            onPasteRef.current(destination, payload.paths);
        }

        void getCurrentWebview()
            .onDragDropEvent(onDragDrop)
            .then((stop) => {
                if (disposed) stop();
                else unlisten = stop;
            })
            .catch((error) => {
                // A browser-only dev session has no native drag bridge; the
                // pointer drag keeps working without it.
                log.error("Failed to listen for native drag and drop:", error);
            });

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, []);

    return { onPointerDown };
}
