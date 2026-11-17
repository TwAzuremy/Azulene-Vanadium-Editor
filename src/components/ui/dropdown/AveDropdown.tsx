import "./ave-dropdown.scss";
import {
    forwardRef,
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import type { ComponentSize } from "@type/components/component.type.ts";
import { combinedClassName } from "@lib/dom/className.ts";

/** Distance between the trigger and the menu, mirrored by the stylesheet. */
const MENU_GAP = 8;
/** The menu never touches the window edge. */
const VIEWPORT_MARGIN = 8;
/** A menu squeezed below this height is not worth showing. */
const MIN_MENU_HEIGHT = 48;
/** The stylesheet caps the menu at this share of the viewport. */
const MAX_VIEWPORT_SHARE = 0.5;

export type AveDropdownOption = {
    /** Committed as the value when the option is chosen. */
    value: string;
    /** Shown in the list; also the text the search matches. */
    label: string;
    disabled?: boolean;
};

export type AveDropdownProps = {
    /** @default "medium" */
    size?: ComponentSize;
    /** Options in display order. */
    options?: AveDropdownOption[];
    /** Selected value; pass it to make the dropdown controlled. */
    value?: string;
    /** Initial value of an uncontrolled dropdown. */
    defaultValue?: string;
    /** Called when an option is chosen — never while the search text changes. */
    onChange?: (value: string, option: AveDropdownOption) => void;
    /**
     * Keeps the input read-only and the menu a plain list.
     *
     * When `false` the input becomes a search box that filters by substring;
     * the typed text is not a value, so nothing is committed until an option
     * is clicked (or confirmed with Enter).
     *
     * @default true
     */
    readOnly?: boolean;
    placeholder?: string;
    disabled?: boolean;
    /** Forwarded to the inner input so a form can read the selected value. */
    name?: string;
    className?: string;
} & Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    | "type"
    | "size"
    | "value"
    | "defaultValue"
    | "onChange"
    | "readOnly"
    | "disabled"
    | "name"
    | "className"
    | "children"
>;

/**
 * A select control with an optional search box.
 *
 * The trigger is an `<input>` rather than a button: read-only it behaves like a
 * select (click to open, the value is the selected label), editable it becomes
 * a combobox whose text filters the list by substring. A typed title is not a
 * value — a search in progress must not overwrite what the form already holds,
 * so only clicking an option (or Enter on the highlighted one) commits.
 *
 * The menu measures itself when it opens: it drops down unless the list would
 * overflow the window bottom, in which case it is placed above the trigger.
 * When neither side has room it still opens downward and scrolls inside, which
 * keeps the panel usable on short windows instead of hiding it.
 */
const AveDropdown = forwardRef<HTMLInputElement, AveDropdownProps>(function AveDropdown(
    {
        size = "medium",
        options = [],
        value,
        defaultValue,
        onChange,
        readOnly = true,
        placeholder,
        disabled = false,
        name,
        className,
        ...props
    },
    ref,
) {
    const rootRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const listId = useId();

    const [open, setOpen] = useState(false);
    const [placement, setPlacement] = useState<"top" | "bottom">("bottom");
    const [maxHeight, setMaxHeight] = useState<number | null>(null);
    const [innerValue, setInnerValue] = useState(defaultValue);
    const [query, setQuery] = useState("");
    const [searching, setSearching] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);

    const currentValue = value ?? innerValue;
    const selected = options.find((option) => option.value === currentValue);
    const editable = !readOnly;

    /** Filter text; empty while the dropdown is closed or nothing was typed. */
    const search = editable && open && searching ? query.trim().toLowerCase() : "";
    const filtered = useMemo(() => {
        if (search === "") return options;

        return options.filter((option) => option.label.toLowerCase().includes(search));
    }, [options, search]);

    const displayValue = editable && open ? query : (selected?.label ?? "");

    const setInputRef = useCallback(
        (element: HTMLInputElement | null) => {
            inputRef.current = element;

            if (typeof ref === "function") {
                ref(element);
            } else if (ref !== null) {
                ref.current = element;
            }
        },
        [ref],
    );

    const openMenu = useCallback(() => {
        if (disabled) return;

        setOpen(true);
        setSearching(false);
        setQuery(selected?.label ?? "");
        setActiveIndex(options.findIndex((option) => !option.disabled));
    }, [disabled, options, selected]);

    const closeMenu = useCallback(() => {
        setOpen(false);
        setSearching(false);
        setQuery("");
        setActiveIndex(-1);
    }, []);

    const selectOption = useCallback(
        (option: AveDropdownOption) => {
            if (option.disabled) return;

            if (value === undefined) setInnerValue(option.value);
            onChange?.(option.value, option);
            closeMenu();
            inputRef.current?.focus();
        },
        [closeMenu, onChange, value],
    );

    const moveActive = useCallback(
        (step: number) => {
            if (filtered.length === 0) return;

            let next = activeIndex;
            for (let attempt = 0; attempt < filtered.length; attempt += 1) {
                next = (next + step + filtered.length) % filtered.length;
                if (!filtered[next].disabled) break;
            }
            setActiveIndex(next);
        },
        [activeIndex, filtered],
    );

    /**
     * Picks the side with room and caps the list to it.
     *
     * The list is measured through its own scroll content rather than the
     * collapsing wrapper: while the grid row animates from `0fr` the wrapper
     * only reports the height reached so far, which would freeze the panel at
     * whatever size the first frame happened to have.
     */
    const measure = useCallback(() => {
        const trigger = triggerRef.current;
        const content = contentRef.current;
        if (trigger === null || content === null) return;

        const list = content.querySelector<HTMLElement>(".ave-scroll-container__content");
        const rect = trigger.getBoundingClientRect();
        const natural = Math.min(
            list?.scrollHeight ?? content.scrollHeight,
            Math.round(window.innerHeight * MAX_VIEWPORT_SHARE),
        );
        const spaceBelow = window.innerHeight - rect.bottom - MENU_GAP - VIEWPORT_MARGIN;
        const spaceAbove = rect.top - MENU_GAP - VIEWPORT_MARGIN;

        // Only move the panel up when that actually helps; if both sides are
        // too short the menu keeps its default downward placement and scrolls.
        const next: "top" | "bottom" =
            natural > spaceBelow && natural <= spaceAbove ? "top" : "bottom";
        const available = next === "bottom" ? spaceBelow : spaceAbove;

        setPlacement(next);
        setMaxHeight(Math.max(MIN_MENU_HEIGHT, Math.min(natural, available)));
    }, []);

    useLayoutEffect(() => {
        if (!open) return;

        measure();

        const onViewportChange = () => measure();
        window.addEventListener("resize", onViewportChange);
        document.addEventListener("scroll", onViewportChange, true);

        return () => {
            window.removeEventListener("resize", onViewportChange);
            document.removeEventListener("scroll", onViewportChange, true);
        };
    }, [filtered.length, measure, open]);

    useEffect(() => {
        if (!open) return;

        const onPointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (rootRef.current?.contains(target) === true) return;

            closeMenu();
        };

        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
    }, [closeMenu, open]);

    useEffect(() => {
        if (!open || activeIndex < 0) return;

        const highlighted = contentRef.current?.querySelector<HTMLElement>(
            `[data-index="${activeIndex}"]`,
        );
        highlighted?.scrollIntoView({ block: "nearest" });
    }, [activeIndex, open]);

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (disabled) return;

        if (event.key === "ArrowDown") {
            event.preventDefault();
            if (!open) openMenu();
            else moveActive(1);
            return;
        }

        if (event.key === "ArrowUp") {
            event.preventDefault();
            if (open) moveActive(-1);
            return;
        }

        if (event.key === "Enter") {
            if (!open) return;
            event.preventDefault();
            const option = filtered[activeIndex];
            if (option !== undefined) selectOption(option);
            return;
        }

        if (event.key === "Escape" && open) {
            event.preventDefault();
            closeMenu();
            return;
        }

        if (event.key === "Tab") closeMenu();
    };

    const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        if (!editable) return;

        setQuery(event.target.value);
        setSearching(true);
        setActiveIndex(0);
        if (!open) setOpen(true);
    };

    const highlighted = open && activeIndex >= 0 && filtered[activeIndex] !== undefined;
    const empty = open && filtered.length === 0;

    return (
        <div
            ref={rootRef}
            className={combinedClassName("ave-dropdown", `ave-dropdown__size--${size}`, className)}
            data-open={open}
            data-placement={placement}
            data-disabled={disabled || undefined}
            data-empty={empty || undefined}
            style={
                maxHeight === null
                    ? undefined
                    : ({ "--dropdown-max-height": `${maxHeight}px` } as React.CSSProperties)
            }
        >
            <div
                ref={triggerRef}
                className={"ave-dropdown__trigger"}
                onClick={() => {
                    if (!open) openMenu();
                }}
            >
                <input
                    {...props}
                    ref={setInputRef}
                    className={"ave-dropdown__input"}
                    type={"text"}
                    role={"combobox"}
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-autocomplete={editable ? "list" : undefined}
                    aria-activedescendant={highlighted ? `${listId}-${activeIndex}` : undefined}
                    value={displayValue}
                    readOnly={readOnly}
                    disabled={disabled}
                    name={name}
                    placeholder={placeholder}
                    onChange={handleInputChange}
                    onFocus={() => {
                        if (!open) openMenu();
                    }}
                    onKeyDown={handleKeyDown}
                />
                <AveButton
                    size={"small"}
                    className={"ave-dropdown__arrow"}
                    icon={<AveIcon name={"down"} size={"small"} />}
                    disabled={disabled}
                    aria-label={"Toggle options"}
                    clickAnimate={"off"}
                    onClick={(event) => {
                        event.stopPropagation();
                        if (open) closeMenu();
                        else openMenu();
                    }}
                />
            </div>
            <div className={"ave-dropdown__menu"} data-placement={placement}>
                <div ref={contentRef} className={"ave-dropdown__content"}>
                    <AveScrollContainer horizontal={false} fade={true}>
                        <div
                            className={"ave-dropdown__list"}
                            id={listId}
                            role={"listbox"}
                            aria-labelledby={undefined}
                        >
                            {filtered.map((option, index) => (
                                <div
                                    key={option.value}
                                    id={`${listId}-${index}`}
                                    className={"ave-dropdown__option"}
                                    role={"option"}
                                    aria-selected={option.value === currentValue}
                                    aria-disabled={option.disabled || undefined}
                                    data-index={index}
                                    data-active={index === activeIndex || undefined}
                                    data-disabled={option.disabled || undefined}
                                    onClick={() => selectOption(option)}
                                    onMouseEnter={() => {
                                        if (!option.disabled) setActiveIndex(index);
                                    }}
                                >
                                    {option.label}
                                </div>
                            ))}
                        </div>
                    </AveScrollContainer>
                </div>
            </div>
        </div>
    );
});

export default AveDropdown;
