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
import { createPortal } from "react-dom";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import type { ComponentSize } from "@type/components/component.type.ts";
import { combinedClassName } from "@lib/dom/className.ts";

/** Distance between the trigger and the menu, applied by `measure()`. */
const MENU_GAP = 8;
/** The menu never touches the window edge. */
const VIEWPORT_MARGIN = 8;
/** Used when the stylesheet's max height cannot be read as a length. */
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
    const menuRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    /** Tracks the open transition so the highlight is seeded only on opening. */
    const wasOpenRef = useRef(false);
    const listId = useId();

    const [open, setOpen] = useState(false);
    const [placement, setPlacement] = useState<"top" | "bottom">("bottom");
    /** Viewport coordinates of the portalled menu; `undefined` keeps it hidden. */
    const [menuStyle, setMenuStyle] = useState<React.CSSProperties>();
    const [innerValue, setInnerValue] = useState(defaultValue);
    const [query, setQuery] = useState("");
    const [searching, setSearching] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    /** Row the moving highlight sits on; `-1` keeps it hidden. */
    const [highlightIndex, setHighlightIndex] = useState(-1);
    /** Measured box of that row, in list coordinates. */
    const [highlightBox, setHighlightBox] = useState<{ top: number; height: number }>();
    const [highlightVisible, setHighlightVisible] = useState(false);
    /** Suppresses the slide for the frame the highlight reappears. */
    const [highlightInstant, setHighlightInstant] = useState(false);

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
        setHighlightIndex(-1);
        setHighlightVisible(false);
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
            // The keyboard moves the same band the pointer does.
            if (highlightIndex < 0) setHighlightInstant(true);
            setHighlightIndex(next);
        },
        [activeIndex, filtered, highlightIndex],
    );

    /**
     * Picks the side with room for the list.
     *
     * The panel's height itself is pure CSS: the stylesheet caps the list with
     * `--dropdown-max-height`, and the menu reveals itself with opacity and a
     * small offset, so it is already at its final height while the transition
     * runs. This measurement only decides whether the list opens downward or
     * upward, so it reads the list's own scroll content — the part that has to
     * fit on screen — rather than the panel's box.
     */
    const measure = useCallback(() => {
        const trigger = triggerRef.current;
        const content = contentRef.current;
        if (trigger === null || content === null) return;

        const list = content.querySelector<HTMLElement>(".ave-scroll-container__content");
        const viewport = content.querySelector<HTMLElement>(".ave-scroll-container__viewport");
        const cap =
            viewport === null
                ? Number.NaN
                : Number.parseFloat(getComputedStyle(viewport).maxHeight);
        const natural = Math.min(
            list?.scrollHeight ?? content.scrollHeight,
            Number.isFinite(cap) ? cap : Math.round(window.innerHeight * MAX_VIEWPORT_SHARE),
        );
        const rect = trigger.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom - MENU_GAP - VIEWPORT_MARGIN;
        const spaceAbove = rect.top - MENU_GAP - VIEWPORT_MARGIN;

        // Only move the panel up when that actually helps; if both sides are
        // too short the menu keeps its default downward placement.
        const next: "top" | "bottom" =
            natural > spaceBelow && natural <= spaceAbove ? "top" : "bottom";

        setPlacement(next);

        // The menu is portalled to `body`, so it cannot be positioned by the
        // stylesheet relative to the trigger any more: the viewport rect has to
        // be re-measured whenever either side moves. Scroll and resize both
        // land here, which is what keeps the panel glued to the trigger.
        setMenuStyle({
            left: Math.round(rect.left),
            width: Math.round(rect.width),
            ...(next === "top"
                ? { bottom: Math.round(window.innerHeight - rect.top + MENU_GAP) }
                : { top: Math.round(rect.bottom + MENU_GAP) }),
        });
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

    // Opening puts the highlight back on the selected row (or hides it when
    // nothing is selected); closing forgets where it was, so every open starts
    // from the committed value rather than from the last thing hovered.
    useLayoutEffect(() => {
        if (!open) {
            wasOpenRef.current = false;
            setHighlightIndex(-1);
            setHighlightVisible(false);
            return;
        }

        if (wasOpenRef.current) return;
        wasOpenRef.current = true;

        setHighlightVisible(false);
        setHighlightInstant(true);
        setHighlightIndex(
            search === "" ? filtered.findIndex((option) => option.value === currentValue) : -1,
        );
    }, [currentValue, filtered, open, search]);

    // The list is the scroll content, so the row's own box already is the
    // highlight's box: no viewport maths, and the band scrolls with the rows.
    useLayoutEffect(() => {
        const list = listRef.current;
        if (!open || list === null || highlightIndex < 0) {
            setHighlightVisible(false);
            return;
        }

        const option = list.querySelector<HTMLElement>(`[data-index="${highlightIndex}"]`);
        if (option === null) {
            setHighlightVisible(false);
            return;
        }

        setHighlightBox({ top: option.offsetTop, height: option.offsetHeight });
        setHighlightVisible(true);
    }, [filtered.length, highlightIndex, open]);

    // Reappearing must fade in place, not slide in from the row it last sat
    // on: keep the slide off for the frame that moves it, then allow it again.
    useEffect(() => {
        if (!highlightInstant) return;

        let second = 0;
        const first = requestAnimationFrame(() => {
            second = requestAnimationFrame(() => setHighlightInstant(false));
        });

        return () => {
            cancelAnimationFrame(first);
            cancelAnimationFrame(second);
        };
    }, [highlightInstant]);

    useEffect(() => {
        if (!open) return;

        const onPointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            // The menu is portalled out of the root, so "inside" has two halves.
            if (rootRef.current?.contains(target) === true) return;
            if (menuRef.current?.contains(target) === true) return;

            closeMenu();
        };

        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
    }, [closeMenu, open]);

    useEffect(() => {
        if (!open || activeIndex < 0) return;

        const list = contentRef.current?.querySelector<HTMLElement>(".ave-dropdown__list");
        const viewport = contentRef.current?.querySelector<HTMLElement>(
            ".ave-scroll-container__viewport",
        );
        const highlighted = contentRef.current?.querySelector<HTMLElement>(
            `[data-index="${activeIndex}"]`,
        );
        if (
            list === undefined ||
            list === null ||
            viewport === undefined ||
            viewport === null ||
            highlighted === undefined ||
            highlighted === null
        )
            return;

        // Scroll only the list's own viewport. `scrollIntoView` would also walk
        // up to the page and scroll the editor behind the menu, which is not
        // the surface the user is moving through.
        const height = Number.parseFloat(getComputedStyle(viewport).maxHeight);
        const visible = Number.isFinite(height) ? height : viewport.clientHeight;
        if (visible <= 0) return;

        const listRect = list.getBoundingClientRect();
        const optionRect = highlighted.getBoundingClientRect();
        // Both rects move with the scroller, so their difference is already a
        // content offset — adding scrollTop would compound on every keystroke.
        const top = optionRect.top - listRect.top;
        const bottom = top + optionRect.height;

        if (top < viewport.scrollTop) viewport.scrollTop = top;
        else if (bottom > viewport.scrollTop + visible) viewport.scrollTop = bottom - visible;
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
            event.preventDefault();
            if (!open) {
                openMenu();
                return;
            }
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
        // While the list is being filtered the rows move under the band, so it
        // steps aside until the pointer (or an arrow key) picks a row again.
        setHighlightIndex(-1);
        setHighlightVisible(false);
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
        >
            <div
                ref={triggerRef}
                className={"ave-dropdown__trigger"}
                onClick={() => {
                    // The trigger is the whole read-only control, so it has to
                    // toggle like a select. In editable mode a second click lands
                    // in the search field, so closing there would interrupt typing.
                    if (open) {
                        if (!editable) closeMenu();
                        return;
                    }
                    openMenu();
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
            {createPortal(
                <div
                    ref={menuRef}
                    className={"ave-dropdown__menu"}
                    data-placement={placement}
                    data-open={open}
                    style={menuStyle}
                >
                    <div ref={contentRef} className={"ave-dropdown__content"}>
                        <AveScrollContainer horizontal={false} fade={true}>
                            <div
                                ref={listRef}
                                className={"ave-dropdown__list"}
                                id={listId}
                                role={"listbox"}
                                aria-labelledby={undefined}
                            >
                                <div
                                    className={"ave-dropdown__highlight"}
                                    data-visible={highlightVisible}
                                    data-instant={highlightInstant || undefined}
                                    style={
                                        highlightBox === undefined
                                            ? undefined
                                            : {
                                                  translate: `0 ${highlightBox.top}px`,
                                                  height: highlightBox.height,
                                              }
                                    }
                                    aria-hidden={true}
                                />
                                {filtered.map((option, index) => (
                                    <div
                                        key={option.value}
                                        id={`${listId}-${index}`}
                                        className={"ave-dropdown__option"}
                                        role={"option"}
                                        aria-selected={option.value === currentValue}
                                        aria-disabled={option.disabled || undefined}
                                        data-index={index}
                                        data-disabled={option.disabled || undefined}
                                        onPointerEnter={() => {
                                            if (option.disabled) return;
                                            if (highlightIndex < 0) setHighlightInstant(true);
                                            setHighlightIndex(index);
                                        }}
                                        onClick={() => selectOption(option)}
                                    >
                                        {option.label}
                                    </div>
                                ))}
                            </div>
                        </AveScrollContainer>
                    </div>
                </div>,
                document.body,
            )}
        </div>
    );
});

export default AveDropdown;
