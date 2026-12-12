/**
 * CodeMirror 6 adapter for {@link AveSearchPanel}.
 *
 * The panel is editor-agnostic; this module is the only place that knows how to
 * read and write CodeMirror's search state, how to run its search commands and
 * how to mount a React tree inside a CodeMirror panel.
 */

import {
    closeSearchPanel,
    findNext,
    findPrevious,
    getSearchQuery,
    openSearchPanel,
    replaceAll,
    replaceNext,
    SearchQuery,
    searchPanelOpen,
    setSearchQuery,
} from "@codemirror/search";
import type { Panel, ViewUpdate } from "@codemirror/view";
import type { EditorView } from "@codemirror/view";
import { createRoot } from "react-dom/client";
import AveSearchPanel, {
    type AveSearchAdapter,
    type AveSearchCount,
    type AveSearchDirection,
    type AveSearchQuery,
} from "./AveSearchPanel.tsx";

/**
 * Upper bound on the result count. Counting every match of a common word in a
 * large file would scan the whole document on each keystroke; the panel shows
 * "1000+" beyond this.
 */
const MAX_RESULTS = 1000;

function readQuery(view: EditorView): AveSearchQuery {
    const query = getSearchQuery(view.state);

    return {
        search: query.search,
        replace: query.replace,
        caseSensitive: query.caseSensitive,
        regexp: query.regexp,
        wholeWord: query.wholeWord,
        valid: query.valid,
    };
}

/**
 * Rebuilds the whole query because `SearchQuery` is immutable. Flags omitted
 * from the patch keep their current value, so toggling one option never resets
 * the others.
 */
function writeQuery(view: EditorView, patch: Partial<AveSearchQuery>): void {
    const current = getSearchQuery(view.state);

    const next = new SearchQuery({
        search: patch.search ?? current.search,
        caseSensitive: patch.caseSensitive ?? current.caseSensitive,
        regexp: patch.regexp ?? current.regexp,
        wholeWord: patch.wholeWord ?? current.wholeWord,
        replace: patch.replace ?? current.replace,
    });

    view.dispatch({ effects: setSearchQuery.of(next) });
}

function countMatches(view: EditorView): AveSearchCount {
    const query = getSearchQuery(view.state);

    if (query.search === "" || !query.valid) return { total: 0, capped: false };

    let total = 0;

    try {
        const cursor = query.getCursor(view.state.doc);

        while (total < MAX_RESULTS && !cursor.next().done) total++;
    } catch {
        // An invalid pattern can still be rejected here; report no matches
        // instead of breaking the panel.
        return { total: 0, capped: false };
    }

    return { total, capped: total >= MAX_RESULTS };
}

/** Creates the adapter that {@link AveSearchPanel} drives. */
export function createCodeMirrorSearchAdapter(view: EditorView): AveSearchAdapter & {
    /** Pushes a document/selection change to the panel's subscribers. */
    notify: () => void;
} {
    const listeners = new Set<() => void>();

    return {
        read: () => readQuery(view),
        update: (patch) => writeQuery(view, patch),
        find: (direction: AveSearchDirection) => {
            if (direction === "next") findNext(view);
            else findPrevious(view);
        },
        replace: () => {
            replaceNext(view);
        },
        replaceAll: () => {
            replaceAll(view);
        },
        close: () => {
            closeSearchPanel(view);
        },
        count: () => countMatches(view),
        isReadOnly: () => view.state.readOnly,
        subscribe: (listener) => {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        notify: () => {
            for (const listener of listeners) listener();
        },
    };
}

/**
 * Mounts the React panel in CodeMirror's bottom panel area.
 *
 * CodeMirror adds `cm-panel` to `dom` itself, so the React root renders the
 * `ave-search-panel` element inside a transparent host.
 */
export function createAveSearchPanel(view: EditorView): Panel {
    const dom = document.createElement("div");
    const adapter = createCodeMirrorSearchAdapter(view);
    const root = createRoot(dom);

    root.render(<AveSearchPanel adapter={adapter} />);

    return {
        dom,
        top: false,
        mount() {
            // React renders concurrently, so the input may not exist yet when
            // CodeMirror calls `mount`; the built-in panel focuses its field
            // here, and this panel has to do the same one frame later.
            requestAnimationFrame(() => {
                const input = dom.querySelector<HTMLInputElement>("[main-field]");

                input?.focus();
                input?.select();
            });
        },
        update(update: ViewUpdate) {
            if (update.docChanged || update.selectionSet) adapter.notify();
        },
        destroy() {
            root.unmount();
        },
    };
}

/** Whether the panel is open in `view`; used by the Ctrl+F toggle. */
export function isSearchPanelOpen(view: EditorView): boolean {
    return searchPanelOpen(view.state);
}

export { openSearchPanel, closeSearchPanel };
