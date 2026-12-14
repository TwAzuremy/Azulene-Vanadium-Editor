import { useCallback, useEffect, useRef, useState } from "react";

export type MovingHighlightOptions = {
    /** Rows the band may sit on, as a CSS selector, e.g. `".menu__item"`. */
    rowSelector: string;

    /**
     * When set, a row only counts for this surface if the nearest ancestor
     * carrying this attribute is the surface itself. Nested surfaces (a submenu
     * inside a menu) each keep their own band that way, without either side
     * having to know the tree.
     */
    surfaceAttribute?: string;
};

export type MovingHighlight = {
    /**
     * Goes on the element the band is positioned inside.
     *
     * A callback ref rather than a ref object: a surface may mount well after
     * the hook does (a picker that only renders its menu once a document is
     * ready), and the pointer listeners must follow the node when it appears.
     */
    surfaceRef: React.RefCallback<HTMLDivElement>;

    /** Goes on the band itself. */
    highlightRef: React.RefObject<HTMLDivElement | null>;

    /** Drops the band without a fade — used when the surface goes away. */
    hide: () => void;
};

/**
 * The moving hover background of a menu or list.
 *
 * One absolutely positioned band follows the row under the pointer instead of
 * every row painting its own background, so the highlight slides from row to
 * row. Geometry is read from the row and the surface rects: rows may be
 * separated by dividers and the surface may pad itself, and neither has to be
 * known here.
 *
 * The band is moved imperatively rather than through state: pointer movement
 * would otherwise re-render the whole surface on every row change, and the
 * animation is a CSS transition on the band, not a React update.
 *
 * Rows tint the band by declaring `--moving-highlight-bg`; the band reads the
 * value from whichever row it is currently on.
 */
export function useMovingHighlight({
    rowSelector,
    surfaceAttribute,
}: MovingHighlightOptions): MovingHighlight {
    const [surface, setSurface] = useState<HTMLDivElement | null>(null);
    const highlightRef = useRef<HTMLDivElement | null>(null);
    const rowRef = useRef<HTMLElement | null>(null);

    const surfaceRef = useCallback((node: HTMLDivElement | null) => {
        setSurface(node);
    }, []);

    const hide = useCallback(() => {
        const highlight = highlightRef.current;
        if (highlight === null) return;

        rowRef.current = null;
        highlight.dataset.visible = "false";
    }, []);

    useEffect(() => {
        if (surface === null) return;

        // A freshly mounted surface has no history: its first hover lands in
        // place instead of sliding in from the surface that just went away.
        rowRef.current = null;

        const place = (row: HTMLElement) => {
            const highlight = highlightRef.current;
            if (highlight === null) return;

            const surfaceRect = surface.getBoundingClientRect();
            const rowRect = row.getBoundingClientRect();

            // A row with its own accent (the danger row) tints the band too:
            // the row states the colour, the band is the only thing painting it.
            highlight.style.backgroundColor = getComputedStyle(row)
                .getPropertyValue("--moving-highlight-bg")
                .trim();

            highlight.style.left = `${rowRect.left - surfaceRect.left}px`;
            highlight.style.width = `${rowRect.width}px`;
            highlight.style.height = `${rowRect.height}px`;
            highlight.style.translate = `0 ${rowRect.top - surfaceRect.top}px`;

            // First row after the surface appeared: land on it and only fade.
            // Sliding in from whatever row the band last sat on would read as
            // a swoop across a surface that was just opened.
            if (rowRef.current === null) {
                highlight.dataset.instant = "true";
                requestAnimationFrame(() => {
                    delete highlight.dataset.instant;
                });
            }

            rowRef.current = row;
            highlight.dataset.visible = "true";
        };

        const onPointerOver = (event: PointerEvent) => {
            const origin = event.target;
            if (!(origin instanceof Element)) return;

            const row = origin.closest<HTMLElement>(rowSelector);

            // The pointer is inside a nested surface (an open submenu): that
            // surface has a band of its own, and this one is still on the row
            // the panel hangs from.
            if (surfaceAttribute !== undefined) {
                const owner = row?.closest(`[${surfaceAttribute}]`) ?? null;
                if (row !== null && owner !== surface) return;
            }

            // Dividers, the surface's own padding and disabled rows are not
            // places the band can sit: they leave it exactly where it was.
            // Only leaving the surface (or the surface closing) dismisses it.
            if (row === null || row.dataset.disabled === "true") return;

            if (row !== rowRef.current) place(row);
        };

        const onPointerLeave = () => hide();

        surface.addEventListener("pointerover", onPointerOver);
        surface.addEventListener("pointerleave", onPointerLeave);

        return () => {
            surface.removeEventListener("pointerover", onPointerOver);
            surface.removeEventListener("pointerleave", onPointerLeave);
        };
    }, [hide, rowSelector, surface, surfaceAttribute]);

    return { surfaceRef, highlightRef, hide };
}
