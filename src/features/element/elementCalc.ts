/**
 * Returns the visual center of an element in **document** coordinates.
 *
 * `getBoundingClientRect()` is viewport-relative but already reflects the
 * element's position, transforms and the current scroll, so the midpoint of that
 * rect plus `window.scrollX` / `window.scrollY` gives page coordinates. Use that
 * for consumers in document flow (an overlay parented to `<body>`, a persisted
 * anchor, geometry sent to the backend); subtract the scroll offset back out for
 * a `position: fixed` consumer.
 *
 * The midpoint is of the **rendered** box, so a transformed, rotated or scaled
 * element yields the center of its transformed rect, not of its CSS `left`/`top`
 * box.
 *
 * Caveats:
 * - **Layout must be settled** — called in the same tick as a size/position
 *   change it returns the *old* geometry; measure in `useLayoutEffect`, after
 *   `requestAnimationFrame`, or after `flushSync`.
 * - `display: none` / detached elements have an all-zero rect, so the result is
 *   `{ x: scrollX, y: scrollY }`.
 * - Values can be fractional and negative; round at the call site only when
 *   snapping is actually wanted.
 * - `window.scrollX/Y` covers the **document** scroll only, so the result is off
 *   by the scroll of a scrolling sub-container.
 */
export function getElementCenter(el: HTMLElement): { x: number; y: number } {
    const rect = el.getBoundingClientRect();

    return {
        x: (rect.left + rect.right) / 2 + window.scrollX,
        y: (rect.top + rect.bottom) / 2 + window.scrollY,
    };
}
