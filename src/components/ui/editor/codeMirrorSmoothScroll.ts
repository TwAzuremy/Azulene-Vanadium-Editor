/**
 * Smooth scrolling for search navigation.
 *
 * CodeMirror's `scrollIntoView` effect jumps: it assigns `scrollTop` directly
 * and offers no animation option. `@codemirror/search` exposes the effect it
 * dispatches through its `scrollToMatch` config option, so the jump can be
 * replaced with an eased scroll here — without touching the editor's other
 * scrolling (caret movement, typing) and without a global
 * `scroll-behavior: smooth` rule, which CodeMirror's measure code assumes away:
 * `scrollRectIntoView` reads `scrollTop` back right after writing it.
 *
 * The animation drives one scroll offset over a few frames, so interruptions
 * are cheap: a new jump or any user interaction invalidates the running one.
 */
import type { SelectionRange } from "@codemirror/state";
import { StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { ViewPlugin } from "@codemirror/view";
import { isMotionCollapsed } from "@lib/dom/motion.ts";

/** Shortest animation, in milliseconds, for a jump of a few lines. */
const MIN_DURATION = 120;

/** Longest animation, in milliseconds; longer distances get no slower. */
const MAX_DURATION = 320;

/** Pixels of movement below which a jump is done instantly. */
const MIN_DISTANCE = 2;

/**
 * Placeholder effect for the search extension.
 *
 * `scrollToMatch` has to return an effect, but the scroll happens outside the
 * transaction. `StateEffect.define()` maps with the identity function by
 * default, so the effect survives a `replaceNext` transaction that carries
 * document changes.
 */
const noScroll = StateEffect.define<null>();

/**
 * Token of the animation allowed to write the scroll offset of each view.
 * Bumping it abandons whatever frames are still queued for that view.
 */
const runs = new WeakMap<EditorView, number>();

/** Abandons the animation of `view`, if any is running. */
function cancelScroll(view: EditorView): void {
    runs.set(view, (runs.get(view) ?? 0) + 1);
}

/**
 * Element whose `scrollTop` moves the document.
 *
 * The pane does not scroll on its own: it grows with its document inside
 * `AveScrollContainer`, so the nearest overflowing ancestor is the element that
 * actually scrolls — the same walk `scrollCursorIntoView` does. The fallback is
 * CodeMirror's own scroller, for a view mounted without a scrolling parent.
 */
function scrollerFor(view: EditorView): HTMLElement {
    const scroller = view.scrollDOM;

    if (scroller.scrollHeight > scroller.clientHeight) return scroller;

    for (let parent = scroller.parentElement; parent !== null; parent = parent.parentElement) {
        const { overflowY } = window.getComputedStyle(parent);

        if (/(auto|scroll)/.test(overflowY) && parent.scrollHeight > parent.clientHeight) {
            return parent;
        }
    }

    return scroller;
}

/**
 * Scroll offset that puts the line at `pos` in the vertical centre.
 *
 * The line's screen position is `documentTop` — the top of the first line, in
 * screen coordinates — plus `lineBlockAt().top`, which uses the same document
 * space as CodeMirror's own scroll snapshots. The block height is an estimate
 * for lines that have not been rendered yet, so this is recomputed every frame
 * while the view scrolls and the estimate converges on the real height.
 */
function centeredTop(view: EditorView, scroller: HTMLElement, pos: number): number {
    const block = view.lineBlockAt(pos);
    const visible = scroller.clientHeight;

    const lineTop = view.documentTop + block.top;
    const wanted = scroller.getBoundingClientRect().top + (visible - block.height) / 2;

    const limit = Math.max(0, scroller.scrollHeight - visible);

    return Math.min(Math.max(Math.round(scroller.scrollTop + lineTop - wanted), 0), limit);
}

/** Scrolls `pos` to the middle of the viewport, easing over a few frames. */
function animateScroll(view: EditorView, pos: number): void {
    const scroller = scrollerFor(view);
    const token = (runs.get(view) ?? 0) + 1;
    runs.set(view, token);

    const from = scroller.scrollTop;
    const distance = Math.abs(centeredTop(view, scroller, pos) - from);

    if (isMotionCollapsed()) {
        scroller.scrollTop = centeredTop(view, scroller, pos);
        return;
    }

    if (distance < MIN_DISTANCE) return;

    const duration = Math.min(MAX_DURATION, MIN_DURATION + distance * 0.12);
    const started = performance.now();

    const step = (now: number): void => {
        // A newer jump, or the user scrolling, took over.
        if (runs.get(view) !== token) return;

        const progress = Math.min(1, (now - started) / duration);
        const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;

        // The target is recomputed so the last frame lands exactly on the line,
        // even when CodeMirror refined the heights it scrolled past.
        scroller.scrollTop = from + (centeredTop(view, scroller, pos) - from) * eased;

        if (progress < 1) requestAnimationFrame(step);
    };

    requestAnimationFrame(step);
}

/**
 * Replacement for the search extension's default `scrollToMatch`.
 *
 * The search commands call this while building their transaction, so the
 * scroll is deferred one frame: by then the new selection is in place and the
 * lines around it have been measured. The default alignment ("scroll as little
 * as possible") would leave the match at the edge of the viewport instead of
 * centring it.
 */
export function scrollToMatchSmoothly(
    range: SelectionRange,
    view: EditorView,
): StateEffect<unknown> {
    const pos = range.head;

    requestAnimationFrame(() => animateScroll(view, pos));

    return noScroll.of(null);
}

/**
 * Cancels a running jump as soon as the user takes over.
 *
 * The listeners sit on the scroller, which contains the content: wheel, touch,
 * pointer and key events inside the editor all bubble through it, while the
 * search panel (a sibling in `.cm-panels`) does not, so typing in the query
 * keeps the current animation going.
 */
export const cancelSearchScroll = ViewPlugin.fromClass(
    class {
        private readonly view: EditorView;

        private readonly onInteraction = (): void => {
            cancelScroll(this.view);
        };

        constructor(view: EditorView) {
            this.view = view;

            view.scrollDOM.addEventListener("wheel", this.onInteraction, { passive: true });
            view.scrollDOM.addEventListener("touchstart", this.onInteraction, { passive: true });
            view.scrollDOM.addEventListener("pointerdown", this.onInteraction);
            view.scrollDOM.addEventListener("keydown", this.onInteraction);
        }

        destroy(): void {
            const { scrollDOM } = this.view;

            scrollDOM.removeEventListener("wheel", this.onInteraction);
            scrollDOM.removeEventListener("touchstart", this.onInteraction);
            scrollDOM.removeEventListener("pointerdown", this.onInteraction);
            scrollDOM.removeEventListener("keydown", this.onInteraction);
        }
    },
);
