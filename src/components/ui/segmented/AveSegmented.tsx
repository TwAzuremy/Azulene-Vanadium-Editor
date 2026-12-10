import "./ave-segmented.scss";
import React, { forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ComponentSize } from "@type/components/component.type.ts";
import { combinedClassName } from "@lib/dom/className.ts";

/** Axis the segments line up on; the slider follows it. */
export type AveSegmentedDirection = "horizontal" | "vertical";

/**
 * Props for {@link AveSegmentedItem}.
 *
 * The native `<div>` attributes pass through, except `value` (the segment's
 * identity, not a form value) and `children` (the label).
 */
export type AveSegmentedItemProps = {
    /** Identity of the segment, handed to {@link AveSegmentedProps.onChange}. */
    value: string;

    /**
     * Skips the segment when it is not the selected one: it cannot be clicked
     * or reached with the arrow keys.
     */
    disabled?: boolean;

    /** Label content, typically a string or an `<AveText />`. */
    children?: React.ReactNode;

    /** Extra class on the segment, merged after the BEM name. */
    className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "value" | "children" | "className">;

/** Props accepted by the parent while rendering an item. */
type AveSegmentedItemInternalProps = AveSegmentedItemProps & {
    selected?: boolean;
    onSelect?: () => void;
};

/**
 * One segment of an {@link AveSegmented}. Rendered by the parent, which owns
 * selection and the slider; on its own it is not usable.
 */
const AveSegmentedItem = forwardRef<HTMLDivElement, AveSegmentedItemInternalProps>(
    function AveSegmentedItem(
        {
            value,
            disabled = false,
            selected = false,
            onSelect,
            children,
            className,
            onClick,
            ...props
        },
        ref,
    ) {
        function handleClick(event: React.MouseEvent<HTMLDivElement>): void {
            onClick?.(event);
            if (disabled) return;
            onSelect?.();
        }

        return (
            <div
                {...props}
                ref={ref}
                className={combinedClassName("ave-segmented__item", className)}
                data-value={value}
                data-disabled={disabled || undefined}
                role={"tab"}
                aria-selected={selected}
                aria-disabled={disabled || undefined}
                onClick={handleClick}
            >
                {children}
            </div>
        );
    },
);

/** Box of an element in the coordinate space the slider is positioned in. */
type SliderGeometry = {
    left: number;
    top: number;
    width: number;
    height: number;
};

/**
 * Reads the box of `element` relative to `container`.
 *
 * The slider is absolutely positioned inside the container, so geometry is
 * expressed from the container's border box: the same origin its inline
 * `transform` starts from.
 */
function readGeometry(element: HTMLElement, container: HTMLElement): SliderGeometry {
    const containerRect = container.getBoundingClientRect();
    const rect = element.getBoundingClientRect();

    return {
        left: rect.left - containerRect.left,
        top: rect.top - containerRect.top,
        width: rect.width,
        height: rect.height,
    };
}

/** Resting position of the slider; motion is layered on top of it. */
function writeGeometry(slider: HTMLDivElement, geometry: SliderGeometry): void {
    slider.style.width = `${geometry.width}px`;
    slider.style.height = `${geometry.height}px`;
    slider.style.transform = `translate(${geometry.left}px, ${geometry.top}px)`;
}

/** Compares two resting boxes, so an observer callback with nothing to do is ignored. */
function geometrySignature(geometry: SliderGeometry): string {
    return `${geometry.left}:${geometry.top}:${geometry.width}:${geometry.height}`;
}

/** One keyframe of the swipe, expressed as slider geometry. */
function geometryKeyframe(geometry: SliderGeometry, offset: number, easing?: string): Keyframe {
    const keyframe: Keyframe = {
        offset,
        width: `${geometry.width}px`,
        height: `${geometry.height}px`,
        transform: `translate(${geometry.left}px, ${geometry.top}px)`,
    };

    if (easing !== undefined) keyframe.easing = easing;

    return keyframe;
}

/**
 * Builds the two-phase swipe that carries the slider from `from` to `to`.
 *
 * The edge the slider leaves behind stays pinned while the leading edge
 * travels, so the motion reads as one surface being dragged rather than a box
 * sliding and resizing at the same time:
 *
 * - forward: only the leading edge grows in the first phase, then the trailing
 *   edge catches up while the leading edge stays put;
 * - backward: both edges travel together first (pinning the trailing edge),
 *   then the leading edge retracts on its own.
 *
 * Both phases share the duration and the easing, and the position and the size
 * sit in the same keyframes, so the pinned edge stays mathematically fixed.
 */
function buildSlideKeyframes(
    from: SliderGeometry,
    to: SliderGeometry,
    direction: AveSegmentedDirection,
    easing: string,
): Keyframe[] {
    const forward = direction === "horizontal" ? to.left > from.left : to.top > from.top;

    let stretch: SliderGeometry;

    if (direction === "horizontal") {
        stretch = forward
            ? { ...from, width: to.left + to.width - from.left }
            : {
                  left: to.left,
                  top: from.top,
                  width: from.left + from.width - to.left,
                  height: from.height,
              };
    } else {
        stretch = forward
            ? { ...from, height: to.top + to.height - from.top }
            : {
                  left: from.left,
                  top: to.top,
                  width: from.width,
                  height: from.top + from.height - to.top,
              };
    }

    return [
        geometryKeyframe(from, 0, easing),
        geometryKeyframe(stretch, 0.5, easing),
        geometryKeyframe(to, 1),
    ];
}

/** Parses a CSS time (`150ms`, `0.15s`) into milliseconds. */
function readTime(raw: string, fallback: number): number {
    const value = raw.trim();
    const amount = Number.parseFloat(value);

    if (Number.isNaN(amount)) return fallback;
    if (value.endsWith("ms")) return amount;
    if (value.endsWith("s")) return amount * 1000;

    return fallback;
}

/**
 * Props for {@link AveSegmented}.
 *
 * `children` may only contain {@link AveSegmentedItem} elements; anything else
 * throws, because the slider and the keyboard navigation are driven by the
 * item list, and an unknown element would be a segment the component cannot
 * measure or select.
 */
export type AveSegmentedProps = {
    /**
     * Visual size of the segments and of the box.
     *
     * @default "medium"
     */
    size?: ComponentSize;

    /**
     * Layout direction. The slider always matches the selected segment on that
     * axis: full inner height when horizontal, full inner width when vertical.
     *
     * @default "horizontal"
     */
    direction?: AveSegmentedDirection;

    /**
     * Controlled selection. The slider only moves after this prop changes;
     * {@link AveSegmentedProps.onChange} still reports the requested value.
     */
    value?: string;

    /**
     * Initial selection of an uncontrolled control. Defaults to the first
     * enabled segment so the slider always has somewhere to sit.
     */
    defaultValue?: string;

    /** Called with the value of the segment the user picked. */
    onChange?: (value: string) => void;

    /** Segments; only `<AveSegmented.item>` elements are accepted. */
    children?: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "onChange" | "defaultValue" | "children">;

/**
 * Segmented control: a row (or column) of mutually exclusive segments with a
 * slider that slides to the selected one.
 *
 * The slider is measured from the selected segment rather than computed from
 * an index: segments may have different widths, and their size depends on the
 * font and the label, so only the DOM knows the right geometry.
 *
 * Moving it is a two-phase swipe, not one interpolation: the edge the slider
 * leaves behind stays pinned while the leading edge travels, first stretching
 * across the gap and then letting the trailing edge catch up. The resting
 * position is written as inline style and the motion runs on the Web Animations
 * API, which keeps the mid-phase easing exact and lets a new selection cancel a
 * running swipe from wherever it currently is. The first measurement is applied
 * without animation, so the slider does not fly in from the corner on mount.
 *
 * A `ResizeObserver` re-measures when the container or the selected segment
 * changes size (font loading, translated labels, window resize); that is not a
 * user move, so it parks the slider instead of sliding it. Motion is skipped
 * when the platform asks for reduced motion. Selection is keyboard reachable:
 * arrows move (wrapping around, skipping disabled segments), `Home`/`End` jump
 * to the ends.
 *
 * @example
 * ```tsx
 * <AveSegmented defaultValue="grid" onChange={(value) => setView(value)}>
 *     <AveSegmented.item value="grid">Grid</AveSegmented.item>
 *     <AveSegmented.item value="list">List</AveSegmented.item>
 * </AveSegmented>
 * ```
 */
const AveSegmentedRoot = forwardRef<HTMLDivElement, AveSegmentedProps>(function AveSegmented(
    {
        size = "medium",
        direction = "horizontal",
        value,
        defaultValue,
        onChange,
        children,
        className,
        onKeyDown,
        ...props
    },
    ref,
) {
    const entries = React.Children.toArray(children);

    for (const child of entries) {
        if (!React.isValidElement(child) || child.type !== AveSegmentedItem) {
            throw new Error(
                "[AveSegmented] `children` may only contain <AveSegmented.item> elements.",
            );
        }
    }

    const items = entries as React.ReactElement<AveSegmentedItemProps>[];
    const enabledValues = items
        .filter((item) => !item.props.disabled)
        .map((item) => item.props.value);

    const initialValue =
        defaultValue !== undefined && items.some((item) => item.props.value === defaultValue)
            ? defaultValue
            : enabledValues[0];

    const [innerValue, setInnerValue] = useState<string | undefined>(initialValue);

    const currentValue = value === undefined ? innerValue : value;

    const containerRef = useRef<HTMLDivElement | null>(null);
    const sliderRef = useRef<HTMLDivElement | null>(null);

    /** Running swipe; cancelled when a new selection or a resize retargets it. */
    const animationRef = useRef<Animation | null>(null);

    /** Whether the slider has been placed at least once (no entry animation). */
    const placedRef = useRef(false);

    /** Value the slider rests on; a different value means the user moved it. */
    const previousValueRef = useRef(currentValue);

    /** Where the slider rests, so a resize that changed nothing can be ignored. */
    const restingSignatureRef = useRef("");

    /** Newest selection, for the resize observer which outlives a selection change. */
    const currentValueRef = useRef(currentValue);
    currentValueRef.current = currentValue;

    /** Set when the keyboard moved the selection and the new item must take focus. */
    const focusPendingRef = useRef(false);

    /** Forwards the container node to both the caller and the measuring logic. */
    function setContainerRef(node: HTMLDivElement | null): void {
        containerRef.current = node;

        if (typeof ref === "function") ref(node);
        else if (ref !== null) ref.current = node;
    }

    function select(next: string, focus: boolean): void {
        if (value === undefined) setInnerValue(next);
        focusPendingRef.current = focus;
        if (next !== currentValue) onChange?.(next);
    }

    /** Key of the rendered items, so a changed label list re-measures. */
    const itemKey = items.map((item) => item.props.value).join("\u0000");

    useLayoutEffect(() => {
        // Re-bind after the guard so the closures below keep the narrowed type.
        const containerNode = containerRef.current;
        const sliderNode = sliderRef.current;
        if (containerNode === null || sliderNode === null) return;

        const container: HTMLDivElement = containerNode;
        const slider: HTMLDivElement = sliderNode;

        /** The segment the slider should sit on, when it is rendered. */
        function findSelected(): HTMLElement | null {
            if (currentValue === undefined) return null;

            return container.querySelector<HTMLElement>(
                `.ave-segmented__item[data-value="${CSS.escape(currentValue)}"]`,
            );
        }

        /** Parks the slider on `selected` without motion. */
        function snap(selected: HTMLElement): void {
            animationRef.current?.cancel();
            animationRef.current = null;

            const geometry = readGeometry(selected, container);
            restingSignatureRef.current = geometrySignature(geometry);

            writeGeometry(slider, geometry);
            slider.style.opacity = "1";
        }

        /** Swipes the slider from `from` to `selected`. */
        function swipe(selected: HTMLElement, from: SliderGeometry): void {
            animationRef.current?.cancel();
            animationRef.current = null;

            const to = readGeometry(selected, container);
            restingSignatureRef.current = geometrySignature(to);

            // The target is also the resting style, so dropping the finished
            // animation cannot move the slider again.
            writeGeometry(slider, to);
            slider.style.opacity = "1";

            const styles = getComputedStyle(slider);
            const duration = readTime(styles.getPropertyValue("--segmented-slide-duration"), 300);
            const easing =
                styles.getPropertyValue("--segmented-slide-easing").trim() || "ease-in-out";

            const animation = slider.animate(buildSlideKeyframes(from, to, direction, easing), {
                duration,
                easing: "linear",
                fill: "forwards",
            });

            animationRef.current = animation;
            animation.onfinish = () => {
                animation.cancel();
                if (animationRef.current === animation) animationRef.current = null;
            };
        }

        const selected = findSelected();
        const moved =
            placedRef.current &&
            previousValueRef.current !== undefined &&
            previousValueRef.current !== currentValue;

        if (selected === null) {
            animationRef.current?.cancel();
            animationRef.current = null;
            slider.style.opacity = "0";
        } else if (moved) {
            swipe(selected, readGeometry(slider, container));
        } else {
            snap(selected);
        }

        // Enable the fade only after the first paint, not in the first placement:
        // enabling it in the same frame as the first opacity write would make the
        // mount fade anyway, and that fade reads as the slider's colour flashing.
        if (!placedRef.current) {
            requestAnimationFrame(() => {
                slider.dataset.placed = "true";
            });
        }

        placedRef.current = true;
        previousValueRef.current = currentValue;

        if (focusPendingRef.current) {
            focusPendingRef.current = false;
            container
                .querySelector<HTMLElement>(
                    `.ave-segmented__item[data-value="${CSS.escape(currentValue ?? "")}"]`,
                )
                ?.focus();
        }
    }, [currentValue, direction, size, itemKey]);

    // Labels are laid out by the browser (font loading, translation, window
    // resize), so their boxes have to be re-read instead of computed. This lives
    // in its own effect: an observer re-created per selection fires its first
    // notification right after a swipe has started and would snap it in place.
    // A resize is not a user move, so it parks the slider instead of sliding it.
    useLayoutEffect(() => {
        // Re-bind after the guard so the closure keeps the narrowed type.
        const containerNode = containerRef.current;
        const sliderNode = sliderRef.current;
        if (containerNode === null || sliderNode === null) return;

        const container: HTMLDivElement = containerNode;
        const slider: HTMLDivElement = sliderNode;

        const observer = new ResizeObserver(() => {
            const value = currentValueRef.current;
            const selected =
                value === undefined
                    ? null
                    : container.querySelector<HTMLElement>(
                          `.ave-segmented__item[data-value="${CSS.escape(value)}"]`,
                      );
            if (selected === null) return;

            const geometry = readGeometry(selected, container);
            if (geometrySignature(geometry) === restingSignatureRef.current) return;

            animationRef.current?.cancel();
            animationRef.current = null;
            restingSignatureRef.current = geometrySignature(geometry);

            writeGeometry(slider, geometry);
            slider.style.opacity = "1";
        });

        observer.observe(container);
        for (const item of container.querySelectorAll<HTMLElement>(".ave-segmented__item")) {
            observer.observe(item);
        }

        return () => observer.disconnect();
    }, []);

    // A swipe still running when the control unmounts would keep animating a
    // detached element.
    useEffect(() => () => animationRef.current?.cancel(), []);

    function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;

        if (event.key === "Enter" || event.key === " ") {
            const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(
                ".ave-segmented__item",
            );
            const targetValue = target?.dataset.value;

            if (targetValue !== undefined && target?.dataset.disabled === undefined) {
                event.preventDefault();
                select(targetValue, true);
            }

            return;
        }

        if (enabledValues.length === 0) return;

        const nextKey = direction === "horizontal" ? "ArrowRight" : "ArrowDown";
        const previousKey = direction === "horizontal" ? "ArrowLeft" : "ArrowUp";
        const index = currentValue === undefined ? -1 : enabledValues.indexOf(currentValue);

        let target: string | undefined;

        if (event.key === "Home") target = enabledValues[0];
        else if (event.key === "End") target = enabledValues[enabledValues.length - 1];
        else if (event.key === nextKey) target = enabledValues[(index + 1) % enabledValues.length];
        else if (event.key === previousKey) {
            target = enabledValues[(index - 1 + enabledValues.length) % enabledValues.length];
        } else return;

        event.preventDefault();
        select(target, true);
    }

    return (
        <div
            {...props}
            ref={setContainerRef}
            className={combinedClassName(
                "ave-segmented",
                `ave-segmented__size--${size}`,
                className,
            )}
            data-direction={direction}
            role={"tablist"}
            aria-orientation={direction}
            onKeyDown={handleKeyDown}
        >
            {items.map((item) =>
                React.cloneElement(item as React.ReactElement<AveSegmentedItemInternalProps>, {
                    key: item.props.value,
                    selected: item.props.value === currentValue,
                    onSelect: () => select(item.props.value, false),
                }),
            )}
            <div className={"ave-segmented__slider"} ref={sliderRef} aria-hidden={"true"} />
        </div>
    );
});

/**
 * {@link AveSegmentedRoot} plus the static {@link AveSegmentedItem} entry, so
 * the two live in one import: `<AveSegmented.item value="…">…</AveSegmented.item>`.
 */
const AveSegmented = Object.assign(AveSegmentedRoot, { item: AveSegmentedItem });

export default AveSegmented;
