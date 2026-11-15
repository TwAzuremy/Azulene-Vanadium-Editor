import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useDragStore } from "@/stores/drag.ts";
import FileIcon from "@icons/file.svg?react";
import FolderIcon from "@icons/folder-close.svg?react";
import "./ave-drag-ghost.scss";

/** Offset of the ghost from the pointer, so the cursor keeps the entry visible. */
const GHOST_OFFSET = 12;

/** Last segment of an absolute path, which is the name the row shows. */
function entryName(path: string): string {
    return path.split(/[\\/]/).at(-1) ?? path;
}

/**
 * The picture that follows the pointer while a row is dragged.
 *
 * HTML5 drag and drop drew one for free, but the list had to give its HTML5
 * events up for the shell's drop target (see `useFileDrag`), so the ghost is a
 * component of its own.
 *
 * It is portaled to the body: the list clips and masks its own content, so a
 * `position: fixed` child of it would be cut off at the list's edge instead of
 * following the pointer across the window. While it is mounted it reads the
 * store's `point` in a frame loop and writes its own transform, so a drag costs
 * no React renders — the same reason the rows are positioned directly.
 *
 * Only the in-window part of a drag has a ghost: once the pointer leaves, the
 * shell owns the drag and draws the cursor itself.
 */
function AveDragGhost() {
    const path = useDragStore((state) => state.draggingPath);
    const folder = useDragStore((state) => state.draggingFolder);
    const ghostRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (path === null) return;

        let frame = 0;

        const follow = () => {
            // Schedule first so a throw below cannot stop the loop silently.
            frame = requestAnimationFrame(follow);

            const ghost = ghostRef.current;

            if (ghost === null) return;

            const point = useDragStore.getState().point;

            // Parked off-screen while the pointer is not the list's, rather than
            // unmounted: the drag is still alive, only its preview is not.
            ghost.style.transform =
                point === null
                    ? "translate3d(-100vw, -100vh, 0)"
                    : `translate3d(${point.x + GHOST_OFFSET}px, ${point.y + GHOST_OFFSET}px, 0)`;
        };

        frame = requestAnimationFrame(follow);

        return () => cancelAnimationFrame(frame);
    }, [path]);

    if (path === null) return null;

    const Icon = folder ? FolderIcon : FileIcon;

    return createPortal(
        <div
            ref={ghostRef}
            className={"ave-drag-ghost"}
            aria-hidden={"true"}
            // Off-screen for the frame before the loop positions it, so it does
            // not flash in the corner it was first painted at.
            style={{ transform: "translate3d(-100vw, -100vh, 0)" }}
        >
            <Icon className={"ave-icon ave-icon__size--small"} />
            <span className={"ave-drag-ghost__name"}>{entryName(path)}</span>
        </div>,
        document.body,
    );
}

export default AveDragGhost;
