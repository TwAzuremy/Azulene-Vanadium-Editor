/**
 * Returns the visual center of an element in **document** coordinates.
 *
 * The center is the midpoint of the element's bounding box, converted from
 * viewport-relative to page-relative coordinates:
 *
 * - `getBoundingClientRect()` returns coordinates relative to the **viewport**
 *   (i.e. the visible area), so they already account for the element's
 *   position, `transform`s, scaling, and the current scroll offset,
 * - adding `window.scrollX` / `window.scrollY` converts the result to
 *   **document** coordinates (relative to the top-left of the page).
 *
 * Use the document-relative result when the coordinates will be consumed by
 * something that lives in document flow — an absolutely-positioned overlay
 * whose offset parent is `<body>` (or is not the same scrolling container),
 * a persisted tooltip anchor, a "scroll into view" target, or geometry sent
 * to the backend. If you need viewport coordinates instead (e.g. to place a
 * `position: fixed` element), subtract the scroll offset — or call
 * `getBoundingClientRect()` directly.
 *
 * ## What "center" accounts for
 *
 * The bounding-box midpoint is derived from the **rendered** box, so it
 * reflects the element as the user sees it, not its untransformed layout
 * box. A rotated, scaled, or otherwise `transformed element yields the
 * center of its transformed bounding rect (which for rotations/scales is not
 * the same as the CSS `left`/`top` center). This is usually what you want for
 * visually aligning overlays to an element.
 *
 * ## Caveats
 *
 * - **Layout must be settled.** The returned value reflects the element's
 *   current geometry. If called before layout (e.g. in the same tick that
 *   changed the element's size / position), it returns the *old* values. Call
 *   after layout — on `useLayoutEffect`, after `requestAnimationFrame`, or
 *   after `flushSync` — when the measurement matters.
 * - **`display: none` / detached elements** have an all-zero bounding rect,
 *   so the result is `{x: scrollX, y: scrollY}` (the document origin plus
 *   scroll), not a meaningful center. Guard for visibility yourself if the
 *   element's display state is not known.
 * - **Fractional pixels.** The result can be noninteger (fractional
 *   layouts, subpixel transforms). Do not `| 0` or `Math.round` inside a
 *   caller unless you actually want snapping; each consumer has different
 *   needs (CSS accepts subpixel, canvas often does not).
 * - **Scroll on an ancestor is included.** `getBoundingClientRect()` and
 *   `window.scrollX/Y` together account for ancestor scroll as far as the
 *   viewport is concerned, but `window.scrollX/Y` only reflects the
 *   **document** scroll. If the element lives inside a scrolling sub-container,
 *   and you need coordinates relative to that container, this function's
 *   document coordinates will be off by the container's scroll — measure
 *   against the container instead.
 *
 * @param el - The element to measure. Must be attached to the document (and
 *   rendered) for the result to be meaningful.
 * @returns The element's center in page coordinates, as
 *   `{ x, y }`. `x` grows to the right from the left edge of the document;
 *   `y` grows downward from the top. Can be fractional; can be negative if the
 *   element is above / to the left of the document origin (possible with
 *   transforms or absolutely-positioned elements).
 *
 * @example
 * ```ts
 * // Anchor an absolutely-positioned overlay (parented to <body>) to the
 * // element's center, at the center regardless of scroll:
 * const { x, y } = getElementCenter(buttonEl);
 * overlay.style.left = `${x}px`;
 * overlay.style.top = `${y}px`;
 * overlay.style.transform = "translate(-50%, -50%)";
 * ```
 *
 * @example
 * ```ts
 * // Draw a dot at the center of an element on a full-page <canvas> that
 * // already uses document coordinates:
 * const { x, y } = getElementCenter(targetEl);
 * ctx.arc(x, y, 4, 0, Math.PI * 2);
 * ```
 *
 * @example
 * ```ts
 * // Viewport-relative center (for a `position: fixed` element), by
 * // subtracting the scroll offset back out:
 * const { x, y } = getElementCenter(el);
 * const vx = x - window.scrollX;
 * const vy = y - window.scrollY;
 * ```
 */
export function getElementCenter(el: HTMLElement): { x: number, y: number } {
    const rect = el.getBoundingClientRect();

    return {
        x: (rect.left + rect.right) / 2 + window.scrollX,
        y: (rect.top + rect.bottom) / 2 + window.scrollY
    }
}
