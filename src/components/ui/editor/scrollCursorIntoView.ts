import type { EditorView } from "codemirror";

/** Gap kept between the cursor and the edge of the visible area, in pixels. */
const EDGE_MARGIN = 8;

/**
 * Scrolls the nearest scrolling ancestor of the editor so that the primary
 * cursor stays inside the visible area.
 *
 * CodeMirror normally does this itself: `scrollRectIntoView` walks from its
 * scroller up the ancestor chain and scrolls every element that can actually
 * scroll. Mounting the editor inside an outer scroll container breaks one
 * assumption of that walk — the scroller itself no longer overflows, since the
 * editor grows with its document — and updates that move the cursor without
 * asking CodeMirror to scroll (a paste, an undo, a programmatic dispatch) can
 * leave the cursor outside the container's viewport.
 *
 * Called after CodeMirror's own measure pass, so `coordsAtPos` already reflects
 * the new layout; it only moves the container when the cursor is really out of
 * sight, which keeps normal typing from fighting CodeMirror's own scrolling.
 */
export function scrollCursorIntoView(view: EditorView): void {
    if (!view.dom.isConnected) return;

    const coords = view.coordsAtPos(view.state.selection.main.head);
    if (coords === null) return;

    const scroller = findScrollingAncestor(view.scrollDOM);
    if (scroller === null) return;

    const bounds = scroller.getBoundingClientRect();
    if (coords.top < bounds.top + EDGE_MARGIN) {
        scroller.scrollTop -= bounds.top + EDGE_MARGIN - coords.top;
    } else if (coords.bottom > bounds.bottom - EDGE_MARGIN) {
        scroller.scrollTop += coords.bottom - bounds.bottom + EDGE_MARGIN;
    }
}

/** Nearest ancestor that can scroll vertically, or `null` when there is none. */
function findScrollingAncestor(element: HTMLElement): HTMLElement | null {
    for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
        const { overflowY } = window.getComputedStyle(parent);
        if (/(auto|scroll)/.test(overflowY) && parent.scrollHeight > parent.clientHeight) {
            return parent;
        }
    }
    return null;
}
