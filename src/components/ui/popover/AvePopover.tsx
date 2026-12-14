import "./ave-popover.scss";
import React, {
    createContext,
    forwardRef,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { createPortal } from "react-dom";
import { combinedClassName } from "@lib/dom/className.ts";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";

/** Maps to `data-placement`: the side of the wrapped element the panel is anchored to. */
export type AvePopoverPlacement = "top" | "bottom" | "left" | "right";

/** Maps to `data-alignment`: where the panel sits along that side. */
export type AvePopoverAlignment = "start" | "center" | "end";

/**
 * Props of {@link AvePopover}. Native `<div>` attributes are forwarded to the root
 * element; `className` is **merged** with `ave-popover`, and the caller cannot
 * override the three `data-*` attributes the stylesheet keys off.
 */
export type AvePopoverProps = {
    /**
     * Emitted as `data-placement`: the side of the wrapped element the panel is
     * anchored to. With the default absolute strategy the placement is carried out
     * in CSS alone; the fixed strategy measures the anchor instead.
     *
     * @default "top"
     */
    placement?: AvePopoverPlacement;

    /**
     * Emitted as `data-alignment`: where the panel sits along that side.
     *
     * @default "center"
     */
    alignment?: AvePopoverAlignment;

    /**
     * How the panel is positioned. `"absolute"` anchors it to the popover's own box
     * in CSS, so a scrolling or clipping ancestor cuts it off. `"fixed"` pins it to
     * the viewport against the anchor's measured box instead, which lets it leave an
     * `overflow: hidden` container — the panel stays a DOM child of the root, so the
     * outside-press check keeps working. Its coordinates are refreshed on resize and
     * on any ancestor scroll while open, because the anchor may move under them.
     *
     * A transformed ancestor becomes the containing block of a fixed element and
     * would clip it again, so keep the popover outside such an ancestor — or pass
     * {@link AvePopoverProps.portal}, which removes the panel from that ancestor
     * entirely.
     *
     * @default "absolute"
     */
    strategy?: "absolute" | "fixed";

    /**
     * Renders the panel into the page's `<body>` instead of inside the popover
     * root, so neither a scroller's `overflow` can clip it nor its size can
     * extend the scrollable area. Implies the fixed positioning of
     * {@link AvePopoverProps.strategy}: the panel is placed from the anchor's
     * measured box, is layered with `--z-index-floating` (a portalled panel leaves
     * every ancestor stacking context), and the root tracks it separately for the
     * outside-press check.
     *
     * Use it for panels that open inside a scroll container or a clipping frame —
     * a dropdown in a settings page, a colour picker in a panel.
     *
     * @default false
     */
    portal?: boolean;

    /**
     * Controlled open state. When provided, the popover never applies a change on
     * its own: clicks on the wrapped element and presses outside are reported
     * through {@link AvePopoverProps.onOpenChange}, and the caller decides. That is
     * what lets a caller fill the panel *before* revealing it, so the open
     * transition plays against the final content instead of an empty box.
     */
    open?: boolean;

    /**
     * Open state of the built-in toggle, used only while {@link AvePopoverProps.open}
     * is `undefined`.
     *
     * @default false
     */
    defaultOpen?: boolean;

    /**
     * Called whenever the popover asks to change its open state — on every click on
     * the wrapped element, and when a press outside closes it. With a controlled
     * `open` the caller is the only one that applies the change.
     */
    onOpenChange?: (open: boolean) => void;
} & React.HTMLAttributes<HTMLDivElement>;

/** Props of {@link AvePopoverContent}; it renders no element of its own. */
export type AvePopoverContentProps = {
    /** The wrapped element whose click toggles the popover; it must accept `onClick`. */
    children?: React.ReactNode;
};

/** Props of {@link AvePopoverTrigger}; native `<div>` attributes are forwarded. */
export type AvePopoverTriggerProps = React.HTMLAttributes<HTMLDivElement>;

type AvePopoverContextValue = {
    /**
     * Asks the owning {@link AvePopover} to flip its open state, so a second click
     * closes it. A controlled owner reports the request through `onOpenChange`
     * instead of applying it, and can leave the popover closed.
     */
    toggle: () => void;

    /**
     * Inline viewport coordinates for a fixed panel, or `undefined` while the panel
     * is positioned by the stylesheet. Owned by the root because only it holds the
     * anchor and knows when layout moves it.
     */
    panelStyle?: React.CSSProperties;

    /**
     * The side of the anchor the panel actually sits on while it is pinned to the
     * viewport — {@link AvePopoverProps.placement}, possibly mirrored to stay in
     * view. The trigger mirrors it as `data-placement`, so a panel with a squared
     * corner cut to point at its anchor can follow the flip.
     */
    resolvedPlacement?: AvePopoverPlacement;

    /** Whether {@link AvePopoverTrigger} should render the panel into `document.body`. */
    portal: boolean;

    /**
     * Whether the popover is open. The trigger mirrors it as `data-open` because a
     * portalled panel cannot be reached from the root's state through an ancestor
     * selector.
     */
    open: boolean;

    /**
     * Registers the panel node with the root. A portalled panel is not a descendant
     * of the root, so the outside-press check cannot reach it through the DOM and
     * needs the node handed over explicitly.
     */
    setPanel: (node: HTMLDivElement | null) => void;
};

const AvePopoverContext = createContext<AvePopoverContextValue | null>(null);

/**
 * Reads the nearest {@link AvePopover}'s context, failing loudly when the
 * compound part is mounted outside its root instead of silently doing nothing.
 */
function useAvePopoverContext(componentName: string): AvePopoverContextValue {
    const context = useContext(AvePopoverContext);
    if (context === null) {
        throw new Error(`<${componentName}> must be rendered inside <AvePopover>.`);
    }

    return context;
}

/** Child props this component merges into, without narrowing the child's own type. */
type AvePopoverClickableProps = {
    onClick?: React.MouseEventHandler<HTMLElement>;
};

/** Props of an element this component only reads `className` / `children` from. */
type AvePopoverWrapperProps = {
    className?: string;
    children?: React.ReactNode;
};

/** Class {@link AveTooltip} puts on its wrapper; see `AveTooltip.tsx`. */
const TOOLTIP_WRAPPER_CLASS_NAME = "ave-tooltip";

/**
 * True for a tooltip wrapper. `<AveTooltip>` paints its `ave-tooltip` class inside
 * its own render, so its element props never carry it — the component type is what
 * catches the common case; the class token covers a plain element (or another
 * wrapper component) that receives `ave-tooltip` through `className` directly.
 * `ave-tooltip__text` (the bubble) never qualifies, because the token is matched
 * whole rather than by substring.
 */
function isTooltipWrapper(element: React.ReactElement): boolean {
    if (element.type === AveTooltip) return true;

    const { className } = element.props as AvePopoverWrapperProps;

    return (
        typeof className === "string" && className.split(/\s+/).includes(TOOLTIP_WRAPPER_CLASS_NAME)
    );
}

/**
 * Clones `element` with an `onClick` that runs its own handler first and then
 * flips the popover's open state.
 *
 * The caller's handler runs **first**, so a child that stops propagation still
 * toggles the popover; only a child that would not receive the click at all (e.g.
 * `disabled`) leaves it untouched.
 */
function withMergedClick(element: React.ReactElement, toggle: () => void): React.ReactElement {
    const elementProps = element.props as AvePopoverClickableProps;

    return React.cloneElement(element as React.ReactElement<AvePopoverClickableProps>, {
        onClick: (event: React.MouseEvent<HTMLElement>) => {
            elementProps.onClick?.(event);
            toggle();
        },
    });
}

/** Applies {@link withToggleOnClick} to every element in `children`; other nodes pass through. */
function mapChildren(children: React.ReactNode, toggle: () => void): React.ReactNode {
    return React.Children.map(children, (child) =>
        React.isValidElement(child) ? withToggleOnClick(child, toggle) : child,
    );
}

/**
 * Wires a tooltip's wrapped element instead of the tooltip wrapper.
 *
 * The tooltip keeps its trigger as `children` and appends its bubble as a sibling
 * `<p>`, so a handler on the wrapper would also fire for clicks on the bubble
 * (which is only meant to display) instead of the element the user actually
 * pressed. Bare text has nothing clickable inside, so the wrapper is the fallback
 * hit target.
 */
function withClickInsideTooltip(
    element: React.ReactElement,
    toggle: () => void,
): React.ReactElement {
    const children = (element.props as AvePopoverWrapperProps).children;
    const hasElementChild = React.Children.toArray(children).some((child) =>
        React.isValidElement(child),
    );

    if (!hasElementChild) return withMergedClick(element, toggle);

    return React.cloneElement(element as React.ReactElement<AvePopoverWrapperProps>, {
        children: mapChildren(children, toggle),
    });
}

/**
 * Returns a copy of `element` that flips the owning {@link AvePopover} when
 * clicked.
 *
 * Fragments are entered rather than cloned — a fragment accepts no `onClick` —
 * and tooltips are skipped in favour of their wrapped element (see
 * {@link withClickInsideTooltip}).
 */
function withToggleOnClick(element: React.ReactElement, toggle: () => void): React.ReactElement {
    if (isTooltipWrapper(element)) return withClickInsideTooltip(element, toggle);

    if (element.type === React.Fragment) {
        return React.cloneElement(element as React.ReactElement<AvePopoverWrapperProps>, {
            children: mapChildren((element.props as AvePopoverWrapperProps).children, toggle),
        });
    }

    return withMergedClick(element, toggle);
}

/**
 * The click target of a {@link AvePopover}: clones every element child and merges
 * its existing `onClick`, then reports the toggle request to the root.
 *
 * It deliberately renders no DOM of its own — the child keeps its element,
 * classes and other handlers — so it relies on the child forwarding `onClick`
 * (every native element and this library's buttons do).
 *
 * An `<AveTooltip>` child is special-cased: its `onClick` goes to the tooltip's
 * wrapped element, not to the `ave-tooltip` wrapper it renders.
 */
function AvePopoverContent({ children }: AvePopoverContentProps) {
    const { toggle } = useAvePopoverContext("AvePopover.Content");

    return <>{mapChildren(children, toggle)}</>;
}

/** Fallback gap between the anchor and the panel when `--popover-distance` is unreadable. */
const POPOVER_DISTANCE_FALLBACK = 8;

/** Reads `--popover-distance` off the popover root so a theme can retune the gap. */
function readPopoverDistance(element: HTMLElement): number {
    const distance = Number.parseFloat(
        getComputedStyle(element).getPropertyValue("--popover-distance"),
    );

    return Number.isFinite(distance) ? distance : POPOVER_DISTANCE_FALLBACK;
}

/** Gap the panel keeps from the viewport edge before it is flipped or clamped. */
const VIEWPORT_MARGIN = 8;

/**
 * Viewport coordinates for a fixed panel, derived from the anchor's measured box.
 *
 * The box is clamped inside the viewport — a wide panel anchored near the edge
 * would otherwise slide past the window edge with no way to pull it back — and
 * the edge the box grows from is pinned to its clamped position: the leading
 * edge for `start`, the trailing edge for `end`, and the midpoint via a
 * percentage transform for `center`. The collapsing grid panel then opens out
 * of its anchor instead of sliding across it.
 *
 * Sizes come from the panel's scroll box (its natural content size) rather than its
 * border box: while closed, or mid-transition, the border box is collapsed, but the
 * content is already laid out at its final size, so clamping against it is exact on
 * the very first paint.
 */
function getFixedPanelStyle(
    anchor: DOMRect,
    placement: AvePopoverPlacement,
    alignment: AvePopoverAlignment,
    distance: number,
    panel: HTMLElement | null,
): React.CSSProperties {
    const width = panel?.scrollWidth ?? 0;
    const height = panel?.scrollHeight ?? 0;

    // Every side is pinned explicitly: the stylesheet's absolute placement rules
    // set some of them, and a leftover edge would fight the coordinates below.
    const style: React.CSSProperties = {
        position: "fixed",
        top: "auto",
        right: "auto",
        bottom: "auto",
        left: "auto",
    };

    /** Pulls `start` back inside `[VIEWPORT_MARGIN, viewport - size - VIEWPORT_MARGIN]`. */
    const clamp = (start: number, size: number, viewport: number) =>
        Math.max(VIEWPORT_MARGIN, Math.min(start, viewport - size - VIEWPORT_MARGIN));

    if (placement === "top" || placement === "bottom") {
        if (placement === "top") style.bottom = window.innerHeight - anchor.top + distance;
        else style.top = anchor.bottom + distance;

        const aligned =
            alignment === "start"
                ? anchor.left
                : alignment === "center"
                  ? anchor.left + anchor.width / 2 - width / 2
                  : anchor.right - width;
        const clamped = clamp(aligned, width, window.innerWidth);

        // Anchor the edge the animation grows out of. The grid track expands
        // from 0 to its natural size, so pinning `left` for an `end`-aligned
        // panel would make it grow from its left edge instead of the anchor's
        // right edge. The center alignment uses a transform so the panel grows
        // outward from its center rather than its left edge.
        if (alignment === "start") {
            style.left = clamped;
        } else if (alignment === "end") {
            style.right = window.innerWidth - (clamped + width);
        } else {
            style.left = clamped + width / 2;
            style.transform = "translateX(-50%)";
        }

        return style;
    }

    if (placement === "left") style.right = window.innerWidth - anchor.left + distance;
    else style.left = anchor.right + distance;

    const aligned =
        alignment === "start"
            ? anchor.top
            : alignment === "center"
              ? anchor.top + anchor.height / 2 - height / 2
              : anchor.bottom - height;
    const clamped = clamp(aligned, height, window.innerHeight);

    if (alignment === "start") {
        style.top = clamped;
    } else if (alignment === "end") {
        style.bottom = window.innerHeight - (clamped + height);
    } else {
        style.top = clamped + height / 2;
        style.transform = "translateY(-50%)";
    }

    return style;
}

/**
 * Keeps a top/bottom panel inside the viewport by mirroring the placement when the
 * requested side has no room and the opposite side has more.
 *
 * The panel's natural size comes from its scroll box rather than its border box:
 * while closed (or mid-transition) the border box is collapsed, but the content is
 * already laid out at its final size inside it, so the very first paint is final
 * and the panel does not visibly jump after opening.
 *
 * Left/right placements are returned untouched: a horizontal flip has no obvious
 * reading and is left to the caller's own placement choice.
 */
function resolveFixedPlacement(
    placement: AvePopoverPlacement,
    anchor: DOMRect,
    panel: HTMLElement | null,
    distance: number,
): AvePopoverPlacement {
    if (placement !== "top" && placement !== "bottom") return placement;
    if (panel === null) return placement;

    const height = panel.scrollHeight;
    const spaceBelow = window.innerHeight - anchor.bottom - distance - VIEWPORT_MARGIN;
    const spaceAbove = anchor.top - distance - VIEWPORT_MARGIN;

    if (placement === "bottom" && height > spaceBelow && spaceAbove > spaceBelow) return "top";
    if (placement === "top" && height > spaceAbove && spaceBelow > spaceAbove) return "bottom";

    return placement;
}

/**
 * The panel of a {@link AvePopover}, rendered inside a `div.ave-popover__trigger`.
 *
 * The outer wrapper is the positioned box the stylesheet moves around, so a
 * caller-supplied `className` lands there. Under the fixed strategy the root also
 * hands down the viewport coordinates for that box; with `portal` the wrapper is
 * instead teleported to `document.body` and carries `data-portal="true"`. The
 * panel content sits one level deeper, inside
 * `div.ave-popover__trigger--animation`, which the stylesheet animates
 * independently of the positioning; visibility itself is driven entirely by the
 * root's `data-open`.
 */
const AvePopoverTrigger = forwardRef<HTMLDivElement, AvePopoverTriggerProps>(
    ({ className, style, children, ...props }, ref) => {
        const { open, panelStyle, portal, resolvedPlacement, setPanel } =
            useAvePopoverContext("AvePopover.Trigger");

        // Hands the node to the root (outside-press check) and to the caller (a
        // portalled panel is placed by inline coordinates, so a caller-measured ref
        // stays useful). Memoised so React does not detach it on every render.
        const setTriggerRef = useCallback(
            (node: HTMLDivElement | null) => {
                setPanel(node);

                if (typeof ref === "function") ref(node);
                else if (ref) ref.current = node;
            },
            [ref, setPanel],
        );

        const panel = (
            <div
                {...props}
                ref={setTriggerRef}
                className={combinedClassName("ave-popover__trigger", className)}
                data-portal={portal ? "true" : void 0}
                data-placement={resolvedPlacement}
                data-open={String(open)}
                style={panelStyle === void 0 ? style : { ...style, ...panelStyle }}
            >
                <div className="ave-popover__trigger--animation">{children}</div>
            </div>
        );

        // A portalled panel leaves the popover root, so no scrolling or clipping
        // ancestor can cut it off; its fixed coordinates come from the root.
        return portal ? createPortal(panel, document.body) : panel;
    },
);

/**
 * A click-toggled popover: the root `<div>` owns the open state and exposes it as
 * `data-open` — `"false"` initially, flipped by every click on the wrapped element
 * — plus the `data-placement` / `data-alignment` consumed by the stylesheet.
 *
 * The popover is uncontrolled by default. Passing `open` hands the state to the
 * caller: clicks and outside presses then only *ask* for a change via
 * `onOpenChange`, which lets a caller load the panel's content first and reveal it
 * afterwards.
 *
 * While open, a pointer press anywhere outside the root dismisses it. The root
 * contains both the wrapped element and the panel, so interacting with either one
 * leaves it open; a portalled panel is not a descendant of the root, so the root
 * also holds the panel node the trigger registers.
 *
 * The fixed strategy — and therefore `portal`, which implies it — also keeps the
 * panel inside the viewport: a top/bottom placement mirrors to the opposite side
 * when the requested side has no room and the other side has more, and the cross
 * axis shifts back inside the window edge. The side actually used is exposed as
 * `data-placement` on the trigger, so a panel with a squared corner cut pointing at
 * its anchor can follow the flip.
 *
 * The parts are split the other way round from the DOM order: {@link AvePopoverContent}
 * wraps the element the user clicks, {@link AvePopoverTrigger} holds the panel. Both
 * must be rendered directly inside `<AvePopover>`.
 */
const AvePopover = Object.assign(
    forwardRef<HTMLDivElement, AvePopoverProps>(function AvePopover(
        {
            placement = "top",
            alignment = "center",
            strategy = "absolute",
            portal = false,
            open,
            defaultOpen = false,
            onOpenChange,
            className,
            children,
            ...props
        },
        ref,
    ) {
        const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);

        const isControlled = open !== void 0;
        const isOpen = isControlled ? open : uncontrolledOpen;

        /** Viewport coordinates of a fixed panel; `undefined` uses the stylesheet. */
        const [panelStyle, setPanelStyle] = useState<React.CSSProperties>();

        /**
         * The side the panel actually sits on; differs from `placement` once the
         * panel is mirrored to stay inside the viewport. `undefined` while the
         * stylesheet owns the placement.
         */
        const [resolvedPlacement, setResolvedPlacement] = useState<AvePopoverPlacement>();

        // The root node is needed for the outside-press check, while `ref` is the
        // caller's. A memoised callback ref forwards to it without making React
        // detach and re-attach the root on every render.
        const rootRef = useRef<HTMLDivElement>(null);

        // A portalled panel lives outside the root, so the root keeps its node to
        // treat presses on the panel as inside (see the pointerdown handler below).
        const panelRef = useRef<HTMLDivElement | null>(null);

        const setPanel = useCallback((node: HTMLDivElement | null) => {
            panelRef.current = node;
        }, []);

        const setRootRef = useCallback(
            (node: HTMLDivElement | null) => {
                rootRef.current = node;

                if (typeof ref === "function") ref(node);
                else if (ref) ref.current = node;
            },
            [ref],
        );

        // One request path for both the wrapped click and the outside press, so a
        // controlled owner receives the same `onOpenChange` for either and stays
        // the only writer of its own state.
        const requestOpenChange = useCallback(
            (next: boolean) => {
                if (!isControlled) setUncontrolledOpen(next);
                onOpenChange?.(next);
            },
            [isControlled, onOpenChange],
        );

        // Re-created only when the open state or the measured panel position
        // changes: consumers re-render exactly on the change they care about.
        const contextValue = useMemo(
            () => ({
                toggle: () => requestOpenChange(!isOpen),
                panelStyle,
                resolvedPlacement,
                portal,
                open: isOpen,
                setPanel,
            }),
            [isOpen, panelStyle, portal, requestOpenChange, resolvedPlacement, setPanel],
        );

        // Mounted only while open: a closed popover has nothing to dismiss, and
        // keeping the listener off avoids running a document-level handler for
        // every click in the application.
        useEffect(() => {
            if (!isOpen) return;

            // `pointerdown` rather than `click`: the panel should disappear as soon
            // as the user presses elsewhere, even if that press turns into a drag.
            // Capture phase so an outside element that stops propagation still
            // dismisses. Presses on the wrapped element are inside the root, so they
            // reach its own `onClick` and close it by toggling instead; a portalled
            // panel is checked through the node it registered.
            const handlePointerDown = (event: PointerEvent) => {
                const root = rootRef.current;
                if (root === null) return;
                if (
                    event.target instanceof Node &&
                    (root.contains(event.target) ||
                        panelRef.current?.contains(event.target) === true)
                ) {
                    return;
                }

                requestOpenChange(false);
            };

            document.addEventListener("pointerdown", handlePointerDown, true);

            return () => document.removeEventListener("pointerdown", handlePointerDown, true);
        }, [isOpen, requestOpenChange]);

        // A fixed panel is laid out against the viewport, not against the popover
        // root, so a scrolling or clipping ancestor cannot cut it off. Its position
        // comes from the anchor's measured box and has to follow that box whenever
        // the page or an ancestor scrolls; the layout effect keeps the coordinates
        // in the same commit as the open state, so the first paint is already right.
        //
        // The coordinates also outlive `isOpen`: clearing them on close would drop
        // the inline placement and leave the panel at the stylesheet's static spot,
        // so the exit transition would play somewhere else (or, after a fixed
        // panel loses its coordinates, above the window) instead of collapsing in
        // place. Only a panel whose placement the stylesheet owns is reset.
        useLayoutEffect(() => {
            const needsCoordinates = portal || strategy === "fixed";

            if (!needsCoordinates) {
                setPanelStyle(void 0);
                setResolvedPlacement(void 0);
                return;
            }

            const anchor = rootRef.current;
            if (anchor === null) return;

            const update = () => {
                const anchorRect = anchor.getBoundingClientRect();
                const distance = readPopoverDistance(anchor);
                const nextPlacement = resolveFixedPlacement(
                    placement,
                    anchorRect,
                    panelRef.current,
                    distance,
                );
                const coordinates = getFixedPanelStyle(
                    anchorRect,
                    nextPlacement,
                    alignment,
                    distance,
                    panelRef.current,
                );

                setResolvedPlacement(nextPlacement);

                // A portalled panel sits directly under `body`, outside every dialog
                // stacking context, so it is layered like a portalled menu.
                setPanelStyle(
                    portal ? { ...coordinates, zIndex: "var(--z-index-floating)" } : coordinates,
                );
            };

            update();

            // A closed panel only needed its resting coordinates once; it has
            // nothing to follow until it opens again.
            if (!isOpen) return;

            window.addEventListener("resize", update);
            document.addEventListener("scroll", update, true);

            return () => {
                window.removeEventListener("resize", update);
                document.removeEventListener("scroll", update, true);
            };
        }, [alignment, isOpen, placement, portal, strategy]);

        return (
            <AvePopoverContext.Provider value={contextValue}>
                <div
                    {...props}
                    ref={setRootRef}
                    className={combinedClassName("ave-popover", className)}
                    data-placement={placement}
                    data-alignment={alignment}
                    data-portal={portal ? "true" : void 0}
                    data-open={String(isOpen)}
                >
                    {children}
                </div>
            </AvePopoverContext.Provider>
        );
    }),
    { Content: AvePopoverContent, Trigger: AvePopoverTrigger },
);

export default AvePopover;
