import "./ave-checkbox-group.scss";
import { combinedClassName } from "@lib/dom/className.ts";
import { ComponentSize } from "@type/components/component.type.ts";
import React, { forwardRef, useEffect, useRef, useState } from "react";
import type { AveCheckboxProps, AveCheckboxValue } from "./AveCheckbox.tsx";

/**
 * Property stamped onto {@link AveCheckbox} so the group can recognise its own
 * children without importing the component at runtime.
 *
 * A runtime import would close the `AveCheckbox ⇄ AveCheckboxGroup` cycle: the
 * checkbox file needs the group for `AveCheckbox.Group`, and whichever module
 * is evaluated second would see the other's binding still in its temporal dead
 * zone. The marker is a plain string, so the group only needs the checkbox's
 * *types* (erased at compile time) and can still reject foreign children.
 */
export const AVE_CHECKBOX_BRAND = "__aveCheckbox";

/** Props of {@link AveCheckboxGroup}. */
export type AveCheckboxGroupProps = {
    /**
     * Controlled selection. When provided, `defaultValue` is ignored and the
     * group only changes after this prop changes.
     */
    value?: AveCheckboxValue[];

    /**
     * Initial selection of an uncontrolled group. Defaults to the values of the
     * children that render with `checked` or `defaultChecked` already set.
     *
     * @default []
     */
    defaultValue?: AveCheckboxValue[];

    /**
     * Called with the next selection and the native event that caused it.
     *
     * The array keeps the order in which the boxes were selected, not their
     * order among the children. A box without a `value` contributes its child
     * index.
     */
    onChange?: (value: AveCheckboxValue[], event: React.ChangeEvent<HTMLInputElement>) => void;

    /**
     * Disables every box in the group. A box can still disable itself on its
     * own; this prop wins when both say so.
     *
     * @default false
     */
    disabled?: boolean;

    /**
     * Size handed to boxes that do not set their own. A box's own `size` wins.
     *
     * @default "medium"
     */
    size?: ComponentSize;

    /**
     * Native `name` handed to boxes that do not set their own, so the group is
     * submitted as a set of values under one key.
     */
    name?: string;

    /**
     * Layout axis of the boxes.
     *
     * @default "vertical"
     */
    direction?: "horizontal" | "vertical";

    /**
     * The group's boxes. Only `<AveCheckbox>` elements are accepted, and they
     * must be direct children: a wrapper component would swallow the props the
     * group has to inject (above all `checked`, which makes every box
     * controlled by the group).
     */
    children?: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "defaultValue" | "onChange">;

/** A child narrow enough to be cloned with the props the group owns. */
type AveCheckboxElement = React.ReactElement<AveCheckboxProps>;

/**
 * True when `node` is an `<AveCheckbox>` rather than a wrapper, a fragment or
 * bare text. The marker lives on the component type itself, so anything that
 * wraps the box (`memo`, a fragment, a custom component) reads as foreign.
 */
function isAveCheckboxElement(node: React.ReactNode): node is AveCheckboxElement {
    if (!React.isValidElement(node)) return false;

    const { type } = node;

    return (
        typeof type !== "string" &&
        (type as unknown as Record<string, unknown>)[AVE_CHECKBOX_BRAND] === true
    );
}

/** Names the offending child in the error thrown for an unsupported child. */
function describeChild(node: React.ReactNode): string {
    if (typeof node === "string" || typeof node === "number") {
        return `the text ${JSON.stringify(node)}`;
    }

    if (!React.isValidElement(node)) return String(node);

    const { type } = node;

    if (typeof type === "string") return `<${type}>`;
    if (type === React.Fragment) return "<Fragment>";

    const name = (type as { displayName?: string }).displayName ?? (type as { name?: string }).name;

    return name === void 0 ? "an unnamed component" : `<${name}>`;
}

/**
 * Coordinates a list of {@link AveCheckbox}es as one selection.
 *
 * The group owns the state: it clones every box with `checked`, `disabled`,
 * `size` and `name` derived from its own props, so the boxes' own
 * `checked`/`defaultChecked` only seed an uncontrolled group. Rejecting a
 * foreign child loudly is deliberate — silently skipping it would leave a
 * checkbox the user can toggle but the group never reports.
 *
 * @example
 * ```tsx
 * <AveCheckbox.Group defaultValue={["a"]} onChange={(value) => setValue(value)}>
 *     <AveCheckbox value="a">Alpha</AveCheckbox>
 *     <AveCheckbox value="b">Beta</AveCheckbox>
 * </AveCheckbox.Group>
 * ```
 */
const AveCheckboxGroup = forwardRef<HTMLDivElement, AveCheckboxGroupProps>(
    function AveCheckboxGroup(
        {
            value,
            defaultValue,
            onChange,
            disabled = false,
            size = "medium",
            name,
            direction = "vertical",
            className,
            children,
            ...props
        },
        ref,
    ) {
        const nodes = React.Children.toArray(children);

        nodes.forEach((node, index) => {
            if (isAveCheckboxElement(node)) return;

            throw new Error(
                `<AveCheckbox.Group> accepts only <AveCheckbox> children, but child ${index} is ${describeChild(node)}.`,
            );
        });

        const boxes = nodes as AveCheckboxElement[];

        // Seeded once: children added later must not silently join the selection.
        const [innerValue, setInnerValue] = useState<AveCheckboxValue[]>(() => {
            if (defaultValue !== void 0) return defaultValue;

            return boxes.flatMap((box, index) => {
                const seed = box.props.checked ?? box.props.defaultChecked;

                return seed === true ? [box.props.value ?? index] : [];
            });
        });

        const selected = value ?? innerValue;

        /**
         * Selection as of the last commit. A click changes one entry; a parent
         * rewriting the whole value ("select all") changes several at once, and
         * only that bulk change is worth sequencing.
         */
        const previousSelectedRef = useRef(selected);

        const isBulkChange =
            selected.filter((entry) => !previousSelectedRef.current.includes(entry)).length > 1;

        useEffect(() => {
            previousSelectedRef.current = selected;
        }, [selected]);

        return (
            <div
                {...props}
                ref={ref}
                role="group"
                aria-disabled={disabled || void 0}
                className={combinedClassName(
                    "ave-checkbox-group",
                    `ave-checkbox-group__direction--${direction}`,
                    className,
                )}
            >
                {boxes.map((box, index) => {
                    const boxValue = box.props.value ?? index;

                    return React.cloneElement(box, {
                        key: box.key ?? index,
                        checked: selected.includes(boxValue),
                        // `checked` makes the box controlled; React warns when both
                        // it and `defaultChecked` reach the input at once.
                        defaultChecked: void 0,
                        disabled: disabled || box.props.disabled,
                        size: box.props.size ?? size,
                        name: box.props.name ?? name,
                        // A bulk change draws the boxes on in sequence; the cap
                        // keeps a long list from turning "select all" into slow
                        // motion (docs/motion §6.3).
                        staggerIndex: isBulkChange ? Math.min(index, 8) : 0,
                        // `onCheck` rather than `onChange`: the box runs it after the
                        // caller's own `onChange`, so handlers keep the natural
                        // inner-to-outer order instead of the group jumping ahead.
                        onCheck: (checked: boolean, event: React.ChangeEvent<HTMLInputElement>) => {
                            box.props.onCheck?.(checked, event);

                            const next = checked
                                ? selected.includes(boxValue)
                                    ? selected
                                    : [...selected, boxValue]
                                : selected.filter((entry) => entry !== boxValue);

                            if (value === void 0) setInnerValue(next);
                            onChange?.(next, event);
                        },
                    });
                })}
            </div>
        );
    },
);

export default AveCheckboxGroup;
