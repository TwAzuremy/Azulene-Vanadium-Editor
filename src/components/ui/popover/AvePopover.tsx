import "./ave-popover.scss";
import React, {
    createContext,
    forwardRef,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { combinedClassName } from "@features/element/idProcessing.ts";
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
     * Emitted as `data-placement`. Positioning itself lives in CSS — this component
     * never measures the anchor or the panel.
     *
     * @default "top"
     */
    placement?: AvePopoverPlacement;

    /**
     * Emitted as `data-alignment`.
     *
     * @default "center"
     */
    alignment?: AvePopoverAlignment;
} & React.HTMLAttributes<HTMLDivElement>;

/** Props of {@link AvePopoverContent}; it renders no element of its own. */
export type AvePopoverContentProps = {
    /** The wrapped element whose click toggles the popover; it must accept `onClick`. */
    children?: React.ReactNode;
};

/** Props of {@link AvePopoverTrigger}; native `<div>` attributes are forwarded. */
export type AvePopoverTriggerProps = React.HTMLAttributes<HTMLDivElement>;

type AvePopoverContextValue = {
    /** Flips the owning {@link AvePopover}'s open state, so a second click closes it. */
    toggle: () => void;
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

/**
 * The panel of a {@link AvePopover}, rendered inside a `div.ave-popover__trigger`.
 *
 * The outer wrapper is the positioned box the stylesheet moves around, so a
 * caller-supplied `className` lands there. The panel content sits one level deeper,
 * inside `div.ave-popover__trigger--animation`, which the stylesheet animates
 * independently of the positioning; visibility itself is driven entirely by the
 * root's `data-open`.
 */
const AvePopoverTrigger = forwardRef<HTMLDivElement, AvePopoverTriggerProps>(
    ({ className, children, ...props }, ref) => (
        <div {...props} ref={ref} className={combinedClassName("ave-popover__trigger", className)}>
            <div className="ave-popover__trigger--animation">{children}</div>
        </div>
    ),
);

/**
 * A click-toggled popover: the root `<div>` owns the open state and exposes it as
 * `data-open` — `"false"` initially, flipped by every click on the wrapped element
 * — plus the `data-placement` / `data-alignment` consumed by the stylesheet.
 *
 * While open, a pointer press anywhere outside the root dismisses it. The root
 * contains both the wrapped element and the panel, so interacting with either one
 * leaves it open; geometry and boundary correction are out of scope here.
 *
 * The parts are split the other way round from the DOM order: {@link AvePopoverContent}
 * wraps the element the user clicks, {@link AvePopoverTrigger} holds the panel. Both
 * must be rendered directly inside `<AvePopover>`.
 */
const AvePopover = Object.assign(
    forwardRef<HTMLDivElement, AvePopoverProps>(function AvePopover(
        { placement = "top", alignment = "center", className, children, ...props },
        ref,
    ) {
        const [isOpen, setIsOpen] = useState(false);

        // The root node is needed for the outside-press check, while `ref` is the
        // caller's. A memoised callback ref forwards to it without making React
        // detach and re-attach the root on every render.
        const rootRef = useRef<HTMLDivElement>(null);

        const setRootRef = useCallback(
            (node: HTMLDivElement | null) => {
                rootRef.current = node;

                if (typeof ref === "function") ref(node);
                else if (ref) ref.current = node;
            },
            [ref],
        );

        // Stable identity: a fresh `toggle` per render would re-render every consumer
        // (Content clones its child) on unrelated parent updates. The functional
        // update keeps the flip correct even if two clicks land before a re-render.
        const contextValue = useMemo(
            () => ({
                toggle: () => setIsOpen((previous) => !previous),
            }),
            [],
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
            // reach its own `onClick` and close it by toggling instead.
            const handlePointerDown = (event: PointerEvent) => {
                const root = rootRef.current;
                if (root === null) return;
                if (event.target instanceof Node && root.contains(event.target)) return;

                setIsOpen(false);
            };

            document.addEventListener("pointerdown", handlePointerDown, true);

            return () => document.removeEventListener("pointerdown", handlePointerDown, true);
        }, [isOpen]);

        return (
            <AvePopoverContext.Provider value={contextValue}>
                <div
                    {...props}
                    ref={setRootRef}
                    className={combinedClassName("ave-popover", className)}
                    data-placement={placement}
                    data-alignment={alignment}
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
