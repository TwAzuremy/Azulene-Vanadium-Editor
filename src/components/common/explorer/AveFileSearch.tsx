import AveIcon from "@ui/icon/AveIcon.tsx";
import AveInput from "@ui/input/AveInput.tsx";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useRef, useState } from "react";
import type { InputEvent } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveCheckbox, { type AveCheckboxValue } from "@ui/checkbox/AveCheckbox.tsx";
import { searchApi } from "@/api/search.ts";
import type { FileEntry } from "@/types/explorer/fs.ts";
import { log } from "@/log/log.ts";
import { IpcError } from "@/ipc/error.ts";
import { notification } from "@/stores/notification.ts";
import {
    isSearchOption,
    readSearchOptions,
    saveSearchOptions,
    toSearchFlags,
    type SearchOption,
} from "@features/explorer/fileSearchOptions.ts";

type AveFileSearchProps = {
    /** Absolute path of the open workspace; there is nothing to search without one. */
    workspacePath: string | null;
    /**
     * Reports what the list should show in place of the workspace tree: the
     * current matches, or `null` once the box is empty again.
     */
    onResults: (results: FileEntry[] | null) => void;
};

function AveFileSearch({ workspacePath, onResults }: AveFileSearchProps) {
    const { t } = useTranslation();

    // Read lazily, like the workspace history: the popover must not open with
    // every toggle unchecked and correct itself one frame later.
    const [searchOptions, setSearchOptions] = useState<SearchOption[]>(readSearchOptions);

    // Bumped by every search, so a slow search for an older query cannot replace
    // the results of the query the user has already typed past.
    const latestSearch = useRef(0);

    // The box is uncontrolled (`AveInput` debounces its events), so the native
    // element is the source of truth for what is typed when a toggle changes.
    const inputRef = useRef<HTMLInputElement>(null);

    // A workspace switch invalidates any search still in flight for the old one.
    useEffect(() => {
        latestSearch.current += 1;
    }, [workspacePath]);

    // Mirror every change, so the toggles on screen are the toggles a reload gets.
    useEffect(() => {
        saveSearchOptions(searchOptions);
    }, [searchOptions]);

    /**
     * Searches the open workspace and hands the matches to the file list.
     *
     * Both the typed query and the toggles call this: the options are part of
     * the request, so the same text can match differently after a toggle.
     *
     * An invalid regular expression is not reported as a failure: while the
     * pattern is still being typed, half-finished groups and escapes are the
     * normal state, and the list simply shows no matches.
     */
    const runSearch = useCallback(
        async (query: string) => {
            const searchId = ++latestSearch.current;

            // An empty query or no workspace ends the search: the list goes back
            // to the tree. The id is bumped first so a search in flight is dropped.
            if (query === "" || workspacePath === null) {
                log.debug(
                    query === ""
                        ? "Search cleared, showing the workspace tree."
                        : "Search skipped, no workspace is open.",
                );
                onResults(null);
                return;
            }

            const started = performance.now();
            log.debug(
                "Searching the workspace:",
                workspacePath,
                "| query:",
                query,
                "| options:",
                searchOptions,
            );

            try {
                const matches = await searchApi.find({
                    folder: workspacePath,
                    query,
                    ...toSearchFlags(searchOptions),
                });

                const elapsed = Math.round(performance.now() - started);

                // A result for an older query is dropped instead of replacing what
                // the latest one reports.
                if (searchId !== latestSearch.current) {
                    log.debug(
                        "Dropping a stale search result:",
                        query,
                        "| matches:",
                        matches.length,
                    );
                    return;
                }

                log.debug(
                    "Search finished:",
                    query,
                    "| matches:",
                    matches.length,
                    "| ms:",
                    elapsed,
                );

                // The backend reports the path, the name and whether the platform
                // hides the file; `ext` and `size` stay unknown — the list renders
                // neither.
                onResults(
                    matches.map((match) => ({
                        path: match.path,
                        name: match.name,
                        isFolder: false,
                        isHidden: match.isHidden,
                        ext: "",
                        size: 0,
                    })),
                );
            } catch (error) {
                // A stale failure belongs to a query the user already replaced.
                if (searchId !== latestSearch.current) return;

                // The backend rejects a pattern it cannot compile as `Validation`.
                // With the regex toggle on that is an ordinary intermediate state,
                // not an error worth interrupting the user with.
                if (
                    searchOptions.includes("useRegex") &&
                    error instanceof IpcError &&
                    error.is("Validation")
                ) {
                    log.debug(
                        "Incomplete regular expression, showing no matches:",
                        query,
                        "| reason:",
                        error.message,
                    );
                    onResults([]);
                    return;
                }

                log.error("Failed to search the workspace:", error, "| query:", query);
                notification.error(t("ave.notification.search.failed"));
                onResults([]);
            }
        },
        [onResults, searchOptions, t, workspacePath],
    );

    /**
     * `AveInput` already debounces this (200 ms) and drops IME composition, so a
     * search starts once the user pauses; Enter and blur flush a pending query.
     */
    function onInput(e: InputEvent<HTMLInputElement>) {
        void runSearch(e.currentTarget.value.trim());
    }

    // The toggles narrow or widen what the same text matches, so re-run the
    // search while the box still has a query. Mount is skipped: the initial
    // selection is not a change, and an empty box has nothing to re-run.
    const previousOptions = useRef(searchOptions);

    useEffect(() => {
        const previous = previousOptions.current;
        previousOptions.current = searchOptions;

        const changed =
            previous.length !== searchOptions.length ||
            previous.some((option) => !searchOptions.includes(option));

        if (!changed) return;

        const query = inputRef.current?.value.trim() ?? "";
        if (query !== "") void runSearch(query);
    }, [runSearch, searchOptions]);

    // The group emits plain values; keep only the toggles this build persists.
    function onOptionsChange(value: AveCheckboxValue[]) {
        setSearchOptions(value.filter(isSearchOption));
    }

    return (
        <div className={"ave-explorer__search"}>
            {/* The workspace is the search root: without one there is nothing to query. */}
            <AveInput
                ref={inputRef}
                size={"small"}
                icon={<AveIcon name={"search"} size={"small"} />}
                placeholder={t("ave.explorer.search.placeholder")}
                onInput={onInput}
                disabled={workspacePath === null}
            />
            <AvePopover placement={"right"} alignment={"start"}>
                <AvePopover.Content>
                    <AveTooltip
                        tip={<AveText tKey={"ave.explorer.search-options.title"} />}
                        placement={"bottom"}
                    >
                        <AveButton
                            icon={<AveIcon name={"sliders"} size={"small"} />}
                            size={"small"}
                        />
                    </AveTooltip>
                </AvePopover.Content>
                <AvePopover.Trigger>
                    <AveCheckbox.Group value={searchOptions} onChange={onOptionsChange}>
                        <AveCheckbox value={"matchCase"}>
                            <AveIcon name={"case"} size={"small"} />
                            <AveText tKey={"ave.explorer.search-options.match-case"} />
                        </AveCheckbox>
                        <AveCheckbox value={"matchWholeWord"}>
                            <AveIcon name={"whole"} size={"small"} />
                            <AveText tKey={"ave.explorer.search-options.whole-word"} />
                        </AveCheckbox>
                        <AveCheckbox value={"useRegex"}>
                            <AveIcon name={"regex"} size={"small"} />
                            <AveText tKey={"ave.explorer.search-options.regex"} />
                        </AveCheckbox>
                    </AveCheckbox.Group>
                </AvePopover.Trigger>
            </AvePopover>
        </div>
    );
}

export default AveFileSearch;
