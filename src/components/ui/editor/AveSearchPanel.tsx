import "./ave-search-panel.scss";
import { combinedClassName } from "@lib/dom/className.ts";
import { getCssVar } from "@lib/dom/css.ts";
import { useEntered } from "@lib/dom/motion.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import AveButton from "@ui/button/AveButton.tsx";
import AveCheckbox from "@ui/checkbox/AveCheckbox.tsx";
import type { AveCheckboxValue } from "@ui/checkbox/AveCheckbox.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveInput from "@ui/input/AveInput.tsx";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";

/**
 * Snapshot of the editor's find/replace state.
 *
 * It is deliberately plain data: a CodeMirror adapter reads it from the search
 * state field, and another editor library can map its own state onto the same
 * shape without touching this component.
 */
export type AveSearchQuery = {
    /** Text (or pattern) being searched for. */
    search: string;

    /** Text used by the replace actions. */
    replace: string;

    /** Match case exactly. */
    caseSensitive: boolean;

    /** Treat {@link AveSearchQuery.search} as a regular expression. */
    regexp: boolean;

    /** Only match whole words. */
    wholeWord: boolean;

    /**
     * Whether the current search string can be executed. An invalid regular
     * expression leaves the count at zero without throwing.
     */
    valid: boolean;
};

/** Which direction {@link AveSearchAdapter.find} moves the selection. */
export type AveSearchDirection = "next" | "previous";

/** Result count plus whether the adapter stopped counting at its cap. */
export type AveSearchCount = { total: number; capped: boolean };

/**
 * Everything the panel needs from an editor.
 *
 * The panel never imports an editor library: it reads a {@link AveSearchQuery},
 * pushes changes back through {@link AveSearchAdapter.update} and calls the
 * actions. A CodeMirror 6 adapter lives in `codeMirrorSearchPanel.tsx`; adding
 * another library means writing another adapter, not another panel.
 */
export type AveSearchAdapter = {
    /** Current query, read synchronously from the editor. */
    read: () => AveSearchQuery;

    /** Applies a partial query change to the editor. */
    update: (patch: Partial<AveSearchQuery>) => void;

    /** Selects the next or previous match, wrapping around the document. */
    find: (direction: AveSearchDirection) => void;

    /** Replaces the current match and moves to the next one. */
    replace: () => void;

    /** Replaces every match in one undoable edit. */
    replaceAll: () => void;

    /** Closes the panel and gives focus back to the editor. */
    close: () => void;

    /** Number of matches for the current query; may be capped by the adapter. */
    count: () => AveSearchCount;

    /** `true` for tier C documents, where replacing must stay disabled. */
    isReadOnly: () => boolean;

    /**
     * Notifies the panel when the document or selection changed outside of it,
     * so the match count stays current while the user edits or clicks around.
     */
    subscribe?: (listener: () => void) => () => void;
};

/** Props of {@link AveSearchPanel}. */
export type AveSearchPanelProps = {
    /** The editor this panel drives. */
    adapter: AveSearchAdapter;

    /** Extra classes merged onto the root. */
    className?: string;
};

/** A navigation button's one-shot animation. */
type NavBump = { direction: AveSearchDirection; sequence: number };

/**
 * The in-editor find/replace panel.
 *
 * Layout: one search row, and a replace row that expands below it. The replace
 * row is always mounted so the grid-row transition has something to animate;
 * CSS collapses it to `0fr` while closed.
 *
 * Keyboard: Escape closes, Enter in the search field goes to the next match,
 * Enter in the replace field replaces the current match. Everything else —
 * typing, shortcuts — is left to the editor and the window shortcut layer.
 */
function AveSearchPanel({ adapter, className }: AveSearchPanelProps) {
    const { t } = useTranslation();

    const [query, setQuery] = useState<AveSearchQuery>(() => adapter.read());
    const [replaceOpen, setReplaceOpen] = useState(false);
    const [, setRevision] = useState(0);
    const [bump, setBump] = useState<NavBump | null>(null);

    const searchRef = useRef<HTMLInputElement>(null);
    const replaceRef = useRef<HTMLInputElement>(null);

    // Mounts below its resting place and rises into it; see `ave-search-panel.scss`.
    const entered = useEntered();
    const [closing, setClosing] = useState(false);
    const closingRef = useRef(false);
    const closeTimerRef = useRef<number | null>(null);

    // The editor may unmount the panel for reasons of its own (a different file
    // being opened); the pending close must not then fire against a dead view.
    useEffect(
        () => () => {
            if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
        },
        [],
    );

    /**
     * Plays the exit transition, then closes the panel in the editor.
     *
     * CodeMirror removes the panel's DOM node the moment `close` runs, so the
     * editor cannot animate the teardown itself: the panel marks itself
     * `data-closing` and only then lets the editor close it, once the exit
     * duration has elapsed.
     */
    const requestClose = useCallback(() => {
        if (closingRef.current) return;

        closingRef.current = true;
        setClosing(true);

        const exit = stringToMilliseconds(getCssVar("--duration-overlay")) ?? 0;

        closeTimerRef.current = window.setTimeout(() => adapter.close(), exit);
    }, [adapter]);

    const readOnly = adapter.isReadOnly();

    // CodeMirror focuses `[main-field]` when it opens the panel; `AveInput`
    // does not expose arbitrary DOM attributes through its props, so the marker
    // is set on the real input once it mounts.
    useEffect(() => {
        searchRef.current?.setAttribute("main-field", "true");
    }, []);

    // Document and selection changes made outside the panel must refresh the
    // result count — `findNext` moving the caret is the common case.
    useEffect(() => adapter.subscribe?.(() => setRevision((value) => value + 1)), [adapter]);

    // Recomputed on every render: a keystroke changes `query`, a document or
    // selection change bumps the revision above, and both re-render the panel.
    const count = adapter.count();
    const total = count.total;

    /** Applies a query change and mirrors the editor's answer back into state. */
    const apply = useCallback(
        (patch: Partial<AveSearchQuery>) => {
            adapter.update(patch);
            setQuery(adapter.read());
        },
        [adapter],
    );

    /** Runs a navigation action and replays its click animation. */
    const navigate = useCallback(
        (direction: AveSearchDirection) => {
            adapter.find(direction);
            setBump((previous) => ({
                direction,
                sequence: (previous?.sequence ?? 0) + 1,
            }));
        },
        [adapter],
    );

    const options = useMemo(() => {
        const selected: AveCheckboxValue[] = [];

        if (query.caseSensitive) selected.push("caseSensitive");
        if (query.wholeWord) selected.push("wholeWord");
        if (query.regexp) selected.push("regexp");

        return selected;
    }, [query.caseSensitive, query.regexp, query.wholeWord]);

    function onOptionsChange(value: AveCheckboxValue[]): void {
        apply({
            caseSensitive: value.includes("caseSensitive"),
            wholeWord: value.includes("wholeWord"),
            regexp: value.includes("regexp"),
        });
    }

    function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
        if (event.key === "Escape") {
            event.preventDefault();
            requestClose();

            return;
        }

        if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;

        event.preventDefault();

        if (event.target === replaceRef.current) {
            if (!readOnly) adapter.replace();
        } else {
            navigate(event.shiftKey ? "previous" : "next");
        }
    }

    const toggleLabel = replaceOpen ? t("ave.search.hide-replace") : t("ave.search.show-replace");

    return (
        <div
            className={combinedClassName("ave-search-panel", className)}
            data-replace-open={replaceOpen}
            data-entered={entered}
            data-closing={closing}
            data-context-menu={"disable"}
            role={"search"}
            aria-label={t("ave.search.title")}
            onKeyDown={handleKeyDown}
        >
            <div className={"ave-search-panel__body"}>
                <div className={"ave-search-panel__search"}>
                    <AveTooltip tip={toggleLabel} placement={"top"}>
                        <AveButton
                            className={"ave-search-panel__toggle"}
                            size={"small"}
                            variant={"transparent"}
                            icon={
                                <span
                                    className={combinedClassName(
                                        "ave-search-panel__toggle-icon",
                                        replaceOpen && "ave-search-panel__toggle-icon--open",
                                    )}
                                >
                                    <AveIcon name={"down"} size={"small"} />
                                </span>
                            }
                            aria-expanded={replaceOpen}
                            aria-label={toggleLabel}
                            onClick={() => setReplaceOpen((open) => !open)}
                        />
                    </AveTooltip>

                    <AveInput
                        ref={searchRef}
                        className={"ave-search-panel__field"}
                        size={"small"}
                        placeholder={t("ave.search.placeholder")}
                        value={query.search}
                        onChange={(event) => apply({ search: event.target.value })}
                    />

                    <span className={"ave-search-panel__result"} aria-live={"polite"}>
                        {t(count.capped ? "ave.search.result-capped" : "ave.search.result", {
                            count: total,
                        })}
                    </span>

                    <AvePopover
                        className={"ave-search-panel__options-popover"}
                        placement={"top"}
                        alignment={"start"}
                        portal={true}
                    >
                        <AvePopover.Content>
                            <AveTooltip
                                tip={<AveText tKey={"ave.search.options"} />}
                                placement={"top"}
                            >
                                <AveButton
                                    className={"ave-search-panel__options"}
                                    size={"small"}
                                    variant={"transparent"}
                                    aria-label={t("ave.search.options")}
                                    icon={<AveIcon name={"sliders"} size={"small"} />}
                                />
                            </AveTooltip>
                        </AvePopover.Content>
                        <AvePopover.Trigger
                            className={"ave-search-panel__options-popover"}
                            data-context-menu={"disable"}
                        >
                            <AveCheckbox.Group value={options} onChange={onOptionsChange}>
                                <AveCheckbox value={"caseSensitive"}>
                                    <AveText tKey={"ave.search.match-case"} />
                                </AveCheckbox>
                                <AveCheckbox value={"wholeWord"}>
                                    <AveText tKey={"ave.search.whole-word"} />
                                </AveCheckbox>
                                <AveCheckbox value={"regexp"}>
                                    <AveText tKey={"ave.search.regex"} />
                                </AveCheckbox>
                            </AveCheckbox.Group>
                        </AvePopover.Trigger>
                    </AvePopover>

                    <span className={"ave-search-panel__nav"}>
                        <AveTooltip
                            tip={<AveText tKey={"ave.search.previous"} />}
                            placement={"top"}
                        >
                            <AveButton
                                className={"ave-search-panel__nav-button"}
                                size={"small"}
                                variant={"transparent"}
                                aria-label={t("ave.search.previous")}
                                onClick={() => navigate("previous")}
                                icon={
                                    <span
                                        key={`previous-${bump?.sequence ?? 0}`}
                                        className={combinedClassName(
                                            "ave-search-panel__nav-icon",
                                            bump?.direction === "previous" &&
                                                "ave-search-panel__nav-icon--up",
                                        )}
                                        onAnimationEnd={() => setBump(null)}
                                    >
                                        <AveIcon name={"arrow-up"} size={"small"} />
                                    </span>
                                }
                            />
                        </AveTooltip>

                        <AveTooltip tip={<AveText tKey={"ave.search.next"} />} placement={"top"}>
                            <AveButton
                                className={"ave-search-panel__nav-button"}
                                size={"small"}
                                variant={"transparent"}
                                aria-label={t("ave.search.next")}
                                onClick={() => navigate("next")}
                                icon={
                                    <span
                                        key={`next-${bump?.sequence ?? 0}`}
                                        className={combinedClassName(
                                            "ave-search-panel__nav-icon",
                                            bump?.direction === "next" &&
                                                "ave-search-panel__nav-icon--down",
                                        )}
                                        onAnimationEnd={() => setBump(null)}
                                    >
                                        <AveIcon name={"arrow-down"} size={"small"} />
                                    </span>
                                }
                            />
                        </AveTooltip>
                    </span>

                    <AveTooltip tip={<AveText tKey={"ave.search.close"} />} placement={"top"}>
                        <AveButton
                            className={"ave-search-panel__close"}
                            size={"small"}
                            variant={"transparent"}
                            aria-label={t("ave.search.close")}
                            icon={<AveIcon name={"close"} size={"small"} />}
                            onClick={() => requestClose()}
                        />
                    </AveTooltip>
                </div>

                <div className={"ave-search-panel__replace"} inert={!replaceOpen}>
                    <div className={"ave-search-panel__replace-row"}>
                        <AveInput
                            ref={replaceRef}
                            className={"ave-search-panel__field"}
                            size={"small"}
                            placeholder={t("ave.search.replace-placeholder")}
                            value={query.replace}
                            disabled={readOnly}
                            onChange={(event) => apply({ replace: event.target.value })}
                        />

                        <AveButton
                            className={"ave-search-panel__action"}
                            size={"small"}
                            text={<AveText tKey={"ave.search.replace"} />}
                            disabled={readOnly}
                            onClick={() => adapter.replace()}
                        />
                        <AveButton
                            className={"ave-search-panel__action"}
                            size={"small"}
                            text={<AveText tKey={"ave.search.replace-all"} />}
                            disabled={readOnly}
                            onClick={() => adapter.replaceAll()}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}

export default AveSearchPanel;
