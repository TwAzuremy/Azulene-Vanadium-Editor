import React, { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./ave-context-menu.scss";
import { combinedClassName } from "@lib/dom/className.ts";
import {
    CONTEXT_MENU_CLASS,
    CONTEXT_MENU_DISABLE_SELECTOR,
    CONTEXT_MENU_ENABLE_SELECTOR,
    resolveContextMenuProvider,
    useContextMenuStore,
} from "@/stores/contextMenu.ts";
import { ContextMenuLevelContext, useContextMenuLevelValue } from "./contextMenuLevel.ts";
import { CONTEXT_MENU_ROW, CONTEXT_MENU_SURFACE } from "./contextMenuSurface.ts";
import { useMovingHighlight } from "@lib/dom/useMovingHighlight.ts";

/**
 * Props of {@link AveContextMenu}. Native `<div>` attributes are forwarded to
 * the root element, with two exceptions: `className` is **merged** with the
 * built-in `ave-context-menu` class instead of replacing it, and `style` may
 * override the `left` / `top` that place the menu. `ref` goes to the root
 * `<div>`.
 */
export type AveContextMenuProps = React.HTMLAttributes<HTMLDivElement>;

/**
 * Global context menu: mount it once near the app root and it serves every
 * right-click target that opted in with `data-context-menu="enable"`.
 *
 * The platform (native) context menu is suppressed **everywhere** in the app,
 * including elements that did not opt in — a right-click there simply opens
 * nothing. Opting in only decides whether the custom menu is shown.
 *
 * Which buttons appear comes from the providers registered through
 * {@link useContextMenuProvider} (see `@/stores/contextMenu.ts`): the deepest
 * enabled element is resolved first, then the most recently registered matching
 * provider supplies the content. With none registered the menu still opens, just
 * empty — that is intentional while the button set is not built yet.
 *
 * Positioning starts at the pointer. Only the right and bottom edges are
 * clamped: a menu that would overflow there is pulled back inside the viewport,
 * while top and left are trusted (the pointer cannot be outside the page). A
 * caller may still pin the menu by overriding `left` / `top` through `style`.
 */
const CONTEXT_MENU_EDGE_MARGIN = 8;

const AveContextMenu = forwardRef<HTMLDivElement, AveContextMenuProps>(
    ({ className, style, ...props }, ref) => {
        const show = useContextMenuStore((s) => s.show);
        const id = useContextMenuStore((s) => s.id);
        const x = useContextMenuStore((s) => s.x);
        const y = useContextMenuStore((s) => s.y);
        const target = useContextMenuStore((s) => s.target);
        const enabled = useContextMenuStore((s) => s.enabled);
        const content = useContextMenuStore((s) => s.content);
        const open = useContextMenuStore((s) => s.open);
        const close = useContextMenuStore((s) => s.close);

        const menuRef = useRef<HTMLDivElement | null>(null);
        const [offset, setOffset] = useState({ x, y });
        const highlight = useMovingHighlight({
            rowSelector: CONTEXT_MENU_ROW,
            surfaceAttribute: CONTEXT_MENU_SURFACE,
        });
        const hideHighlight = highlight.hide;

        // A closed menu keeps its content mounted for the exit fade; the band
        // must not stay lit on a row nobody is pointing at.
        useEffect(() => {
            if (!show) hideHighlight();
        }, [show, hideHighlight]);

        // Deps are the store values, not just `content`: a render function may
        // close over the target it was resolved for, so it has to be re-invoked
        // when that changes. `close` is a stable store action.
        const rendered = useMemo(() => {
            if (typeof content !== "function") return content;
            if (!target || !enabled) return null;
            return content({ target, enabled, close });
        }, [content, target, enabled, close]);

        // Measured after layout so the menu's own size decides whether it has to
        // move: clamping before render would need a guess at its width.
        useLayoutEffect(() => {
            if (!show) return;

            const menu = menuRef.current;
            if (menu === null) return;

            const { width, height } = menu.getBoundingClientRect();
            const maxX = window.scrollX + window.innerWidth - width - CONTEXT_MENU_EDGE_MARGIN;
            const maxY = window.scrollY + window.innerHeight - height - CONTEXT_MENU_EDGE_MARGIN;

            // Top and left are not checked: the pointer that opened the menu
            // cannot be outside the page. A menu wider or taller than the
            // viewport simply starts at its top-left corner.
            const next = { x: Math.min(x, maxX), y: Math.min(y, maxY) };

            // Scale the panel out of the pointer, not out of whichever corner
            // ended up nearest the viewport edge: the origin is the click in the
            // panel's own box, clamped for a caller that pinned the menu.
            const originX = Math.min(Math.max(x - next.x, 0), menu.offsetWidth);
            const originY = Math.min(Math.max(y - next.y, 0), menu.offsetHeight);
            menu.style.setProperty("--menu-origin-x", `${originX}px`);
            menu.style.setProperty("--menu-origin-y", `${originY}px`);

            setOffset((previous) =>
                previous.x === next.x && previous.y === next.y ? previous : next,
            );
        }, [show, x, y, id, rendered]);

        // Top-level rows share one level, so hovering a row closes whichever
        // submenu the pointer just left instead of stacking two open at once.
        const level = useContextMenuLevelValue();

        // Right-click handling lives on the document so it also sees events that
        // bubble out of portals and detached surfaces.
        useEffect(() => {
            const onContextMenu = (event: MouseEvent) => {
                // The platform menu is disabled app-wide, not only on opted-in
                // targets: a right-click must never fall through to the browser,
                // even where no custom menu opens.
                event.preventDefault();

                const origin = event.target;
                if (!(origin instanceof Element)) return;

                // A right-click inside the menu belongs to the menu itself (a
                // nested submenu included): never re-target or dismiss.
                if (origin.closest(`.${CONTEXT_MENU_CLASS}`)) return;

                // An explicit opt-out wins over any enabling ancestor: the
                // surface still sits inside the editor, but its own controls
                // must not summon the editor menu.
                if (origin.closest(CONTEXT_MENU_DISABLE_SELECTOR)) {
                    close();
                    return;
                }

                const enabled = origin.closest(CONTEXT_MENU_ENABLE_SELECTOR);

                // Nothing opted in: the native menu is already suppressed above,
                // so just dismiss ours rather than leaving a stale one floating.
                if (!enabled) {
                    close();
                    return;
                }

                const context = { target: origin, enabled };
                const provider = resolveContextMenuProvider(context);

                open({
                    ...context,
                    // `position: absolute` is relative to the page, not the
                    // viewport, so scroll offset has to be added to the pointer.
                    x: event.clientX + window.scrollX,
                    y: event.clientY + window.scrollY,
                    content: provider ? provider.content(context) : null,
                });
            };

            document.addEventListener("contextmenu", onContextMenu);
            return () => document.removeEventListener("contextmenu", onContextMenu);
        }, [open, close]);

        // Dismissal is only armed while visible: an idle host should not consume
        // clicks or key presses meant for the rest of the app.
        useEffect(() => {
            if (!show) return;

            const onMouseDown = (event: MouseEvent) => {
                const origin = event.target;
                if (origin instanceof Element && origin.closest(`.${CONTEXT_MENU_CLASS}`)) return;
                close();
            };

            const onKeyDown = (event: KeyboardEvent) => {
                if (event.key === "Escape") close();
            };

            // Capture phase: a handler inside the page that stops propagation
            // must not be able to keep the menu floating over its new view.
            document.addEventListener("mousedown", onMouseDown, true);
            window.addEventListener("keydown", onKeyDown);

            return () => {
                document.removeEventListener("mousedown", onMouseDown, true);
                window.removeEventListener("keydown", onKeyDown);
            };
        }, [show, close]);

        return (
            <div
                {...props}
                ref={(node) => {
                    menuRef.current = node;
                    highlight.surfaceRef.current = node;

                    if (typeof ref === "function") ref(node);
                    else if (ref !== null) ref.current = node;
                }}
                className={combinedClassName(CONTEXT_MENU_CLASS, className)}
                data-show={show}
                {...{ [CONTEXT_MENU_SURFACE]: "" }}
                // A hidden menu keeps its last content mounted for the exit
                // fade. `pointer-events: none` on the root is not enough: a
                // descendant may re-enable it (the submenu panel does), and a
                // click during the fade would then hit a row that is already
                // invisible. `inert` takes the whole subtree out of hit testing
                // and the tab order, so a hidden menu can never act again.
                inert={!show}
                // Spread last: a caller may pin the menu (e.g. to a drawer) by
                // overriding `left` / `top`, while the defaults stay in sync with
                // the right-click and the viewport clamp.
                style={{ left: offset.x, top: offset.y, ...style }}
            >
                {/*
                 * One band for the whole surface: rows do not paint their own
                 * hover background, so it can slide between them. It sits under
                 * the rows' content, which is why it is `z-index: -1` inside the
                 * menu's own stacking context.
                 */}
                <div
                    ref={highlight.highlightRef}
                    className={"ave-context-menu__highlight"}
                    aria-hidden={true}
                />
                <React.Fragment key={id}>
                    <ContextMenuLevelContext.Provider value={level}>
                        {rendered}
                    </ContextMenuLevelContext.Provider>
                </React.Fragment>
            </div>
        );
    },
);

export default AveContextMenu;
