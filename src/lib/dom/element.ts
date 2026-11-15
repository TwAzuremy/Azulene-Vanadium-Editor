/**
 * Returns the centre of an element in document coordinates.
 *
 * The viewport rect already reflects transforms and scroll, so adding the page
 * scroll converts it to document space. Layout must be settled first; detached
 * or `display: none` elements yield the scroll offset.
 */
export function getElementCenter(el: HTMLElement): { x: number; y: number } {
    const rect = el.getBoundingClientRect();

    return {
        x: (rect.left + rect.right) / 2 + window.scrollX,
        y: (rect.top + rect.bottom) / 2 + window.scrollY,
    };
}
