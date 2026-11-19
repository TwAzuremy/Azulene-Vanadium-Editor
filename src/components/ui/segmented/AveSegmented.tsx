import "./ave-segmented.scss";
import React, { forwardRef, useLayoutEffect, useRef, useState } from "react";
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
 * font and the label, so only the DOM knows the right geometry. It is
 * positioned with `transform` plus explicit `width`/`height`, which lets one
 * CSS transition move and resize it at the same time; the first measurement
 * runs before paint with the transition disabled, so it does not fly in from
 * the corner on mount.
 *
 * A `ResizeObserver` re-measures when the container or the selected segment
 * changes size (font loading, translated labels, window resize). Selection is
 * keyboard reachable: arrows move (wrapping around, skipping disabled
 * segments), `Home`/`End` jump to the ends.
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

    /** Whether the slider has been placed at least once (no entry animation). */
    const measuredRef = useRef(false);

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

        /** Moves and resizes the slider to the selected segment. */
        function sync(): void {
            const selected =
                currentValue === undefined
                    ? null
                    : container.querySelector<HTMLElement>(
                          `.ave-segmented__item[data-value="${CSS.escape(currentValue)}"]`,
                      );

            if (selected === null) {
                slider.style.opacity = "0";
                return;
            }

            // Before the first paint the slider must appear in place, not slide
            // in from the top-left corner.
            if (!measuredRef.current) {
                slider.style.transition = "none";
                measuredRef.current = true;
            }

            const containerRect = container.getBoundingClientRect();
            const selectedRect = selected.getBoundingClientRect();

            slider.style.width = `${selectedRect.width}px`;
            slider.style.height = `${selectedRect.height}px`;
            slider.style.transform = `translate(${selectedRect.left - containerRect.left}px, ${
                selectedRect.top - containerRect.top
            }px)`;
            slider.style.opacity = "1";

            if (slider.style.transition === "none") {
                requestAnimationFrame(() => {
                    slider.style.transition = "";
                });
            }
        }

        sync();

        if (focusPendingRef.current) {
            focusPendingRef.current = false;
            container
                .querySelector<HTMLElement>(
                    `.ave-segmented__item[data-value="${CSS.escape(currentValue ?? "")}"]`,
                )
                ?.focus();
        }

        // Labels are laid out by the browser (font loading, translation, window
        // resize), so the geometry has to be re-read instead of computed.
        const observer = new ResizeObserver(sync);
        observer.observe(container);

        const selectedNode = container.querySelector<HTMLElement>(
            '.ave-segmented__item[aria-selected="true"]',
        );
        if (selectedNode !== null) observer.observe(selectedNode);

        return () => observer.disconnect();
    }, [currentValue, direction, size, itemKey]);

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
