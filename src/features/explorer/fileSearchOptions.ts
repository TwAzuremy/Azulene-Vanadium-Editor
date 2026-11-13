import { log } from "@/log/log.ts";

/**
 * The toggles offered by the file search popover.
 *
 * The ids are the `matchCase` / `matchWholeWord` / `useRegex` fields of a
 * search request, so an enabled toggle maps onto the request without a table.
 * They are also the persisted ids: renaming one silently resets that toggle for
 * every user — treat them as storage keys, not as labels.
 */
const SEARCH_OPTIONS = ["matchCase", "matchWholeWord", "useRegex"] as const;

/** One search toggle that the popover can show and persist. */
export type SearchOption = (typeof SEARCH_OPTIONS)[number];

/** Match flags of a search request, keyed by the same ids as the toggles. */
export type SearchFlags = Record<SearchOption, boolean>;

/** `localStorage` key holding the enabled search toggles. */
const FILE_SEARCH_OPTIONS_KEY = "file-search-options";

/**
 * True for a stored value this build still knows how to show.
 *
 * Exported because the checkbox group emits plain values: the component narrows
 * them with the same check instead of trusting a cast.
 */
export function isSearchOption(value: unknown): value is SearchOption {
    return SEARCH_OPTIONS.some((option) => option === value);
}

/** Collects the enabled `options` into the flags a search request carries. */
export function toSearchFlags(options: SearchOption[]): SearchFlags {
    return {
        matchCase: options.includes("matchCase"),
        matchWholeWord: options.includes("matchWholeWord"),
        useRegex: options.includes("useRegex"),
    };
}

/**
 * Reads the persisted search toggles, in the order they were checked.
 *
 * The stored value outlives this build (older schemas, hand edits), so it is
 * validated instead of trusted: unknown ids — a toggle that was renamed or
 * removed — are dropped, duplicates collapse, and anything that does not parse
 * falls back to "nothing enabled" rather than breaking the search popover.
 */
export function readSearchOptions(): SearchOption[] {
    try {
        const raw = localStorage.getItem(FILE_SEARCH_OPTIONS_KEY);

        if (raw === null) {
            log.debug("No stored file search options, all toggles start off.");
            return [];
        }

        const parsed: unknown = JSON.parse(raw);

        if (!Array.isArray(parsed)) {
            log.warn("Ignoring the stored file search options: they are not a list.");
            return [];
        }

        const options = [...new Set(parsed.filter(isSearchOption))];

        log.debug("Read the file search options:", options);

        return options;
    } catch (error) {
        log.error("Failed to read the file search options: ", error);

        return [];
    }
}

/** Persists `options` as-is; the in-memory copy stays the source of truth. */
export function saveSearchOptions(options: SearchOption[]) {
    try {
        log.debug("Saving the file search options:", options);
        localStorage.setItem(FILE_SEARCH_OPTIONS_KEY, JSON.stringify(options));
    } catch (error) {
        log.error("Failed to persist the file search options: ", error);
    }
}
