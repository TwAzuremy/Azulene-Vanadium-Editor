import { basicSetup } from "codemirror";
import { indentLess } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
    drawSelection,
    EditorView,
    keymap,
    lineNumbers,
    ViewPlugin,
    type ViewUpdate,
} from "@codemirror/view";
import { search } from "@codemirror/search";
import {
    closeSearchPanel,
    createAveSearchPanel,
    isSearchPanelOpen,
    openSearchPanel,
} from "./codeMirrorSearchPanel.tsx";
import { cancelSearchScroll, scrollToMatchSmoothly } from "./codeMirrorSmoothScroll.ts";
import { getRuntime, peekRuntime } from "@features/editor/docRuntime.ts";
import { useCaretStore } from "@/stores/caret.ts";
import { useConfigStore } from "@/stores/config.ts";
import { useDocStore } from "@/stores/doc.ts";
import {
    AVE_EDITOR_IMPLEMENTATIONS,
    type AveEditorImplementation,
    type AveEditorImplementationOptions,
    type DocumentSnapshot,
    type EditorSlot,
    type ScrollPosition,
    type SlotOptions,
} from "./editorImplementation.ts";

type CachedSlot = {
    state: EditorState;
    scroll: ScrollPosition | null;
    bytes: number;
    usedAt: number;
    /** Slot options the state was built from, kept to re-resolve display settings. */
    options: SlotOptions;
};

/** Indentation unit for space-indented files: four spaces, matching the project style. */
const TAB_SPACES = "    ";

/**
 * 1-based column of `offset` within a line, counting Unicode code points.
 *
 * CodeMirror positions are UTF-16 code units, so subtracting `line.from` from
 * the head reports two columns for astral characters such as emoji. Counting
 * code points keeps the status bar consistent with what the editor shows.
 */
function columnAt(text: string, offset: number): number {
    let column = 1;

    for (let index = 0; index < offset;) {
        const code = text.codePointAt(index) ?? 0;
        index += code > 0xffff ? 2 : 1;
        column += 1;
    }

    return column;
}

/**
 * Inserts one indentation unit at the cursor, or indents the selected lines.
 *
 * The unit comes from the `indentUnit` facet, configured per document when it
 * is loaded: four spaces for space-indented files, a tab for tab-indented
 * ones. CodeMirror's own indentation paths (auto-indent on Enter, indent on
 * input, `indentLess` for Shift-Tab) read the same facet, so all of them stay
 * consistent with the file's existing style.
 */
function insertIndent(view: EditorView): boolean {
    const { state } = view;

    if (state.facet(EditorState.readOnly)) return false;

    const unit = state.facet(indentUnit);

    if (state.selection.ranges.some((range) => !range.empty)) {
        const changes: { from: number; insert: string }[] = [];

        for (const range of state.selection.ranges) {
            const first = state.doc.lineAt(range.from).number;
            let last = state.doc.lineAt(range.to).number;

            // A selection ending at the start of a line must not indent that
            // line: the user selected up to the newline, not past it.
            if (last > first && state.doc.lineAt(range.to).from === range.to) last -= 1;

            for (let number = first; number <= last; number++) {
                changes.push({ from: state.doc.line(number).from, insert: unit });
            }
        }

        view.dispatch({ changes });
        return true;
    }

    view.dispatch(state.replaceSelection(unit));
    return true;
}

/**
 * Lets the last line scroll up to the middle of the editor viewport.
 *
 * The pane scrolls through the surrounding `.ave-scroll-container__viewport`,
 * not through CodeMirror's own scroller, so the extra room has to be padding on
 * the content box rather than `scrollPastEnd()`. Half a viewport is reserved
 * only once the document already fills it: a short file would otherwise grow a
 * scrollbar just to show blank space below its last line.
 */
const trailingViewportSpace = ViewPlugin.fromClass(
    class {
        private readonly host: HTMLElement | null;
        private readonly observer: ResizeObserver;
        private frame = 0;
        private padding = -1;

        constructor(readonly view: EditorView) {
            this.host = view.dom.closest<HTMLElement>(".ave-scroll-container__viewport");

            this.observer = new ResizeObserver(() => this.schedule());
            this.observer.observe(this.host ?? view.scrollDOM);
            this.observer.observe(view.contentDOM);

            this.schedule();
        }

        update(update: ViewUpdate) {
            // The observer covers resizes and reflow; only a document change can
            // alter the natural height without either, so scroll events need no
            // forced layout read.
            if (update.docChanged) this.schedule();
        }

        private schedule() {
            if (this.frame !== 0) return;

            this.frame = requestAnimationFrame(() => {
                this.frame = 0;
                this.apply();
            });
        }

        private apply() {
            const host = this.host;
            if (host === null) return;

            const viewport = host.clientHeight;

            // Subtract the padding this plugin owns before measuring, so a
            // second pass sees the document instead of its own extra space.
            const natural = this.view.contentDOM.offsetHeight - Math.max(this.padding, 0);
            const padding = natural >= viewport ? Math.round(viewport / 2) : 0;

            if (padding === this.padding) return;

            this.padding = padding;
            this.view.contentDOM.style.paddingBottom = padding === 0 ? "" : `${padding}px`;
        }

        destroy() {
            if (this.frame !== 0) cancelAnimationFrame(this.frame);

            this.observer.disconnect();
            this.view.contentDOM.style.paddingBottom = "";
        }
    },
);

/**
 * Mounts a CodeMirror 6 view and implements the tab-switching cache.
 *
 * Only one `EditorView` exists for the whole pane. Every open document owns an
 * `EditorState`; switching tabs is `view.setState(state)` — the cursor,
 * selection, undo history and folds come back without rebuilding text. States
 * are kept in an LRU map bounded by count and estimated text size.
 */
export function mountCodeMirrorEditor(
    host: HTMLElement,
    options: AveEditorImplementationOptions,
): AveEditorImplementation {
    const slots = new Map<string, CachedSlot>();
    let activePath: string | null = null;

    // True while a programmatic replacement (reload) is being dispatched: it
    // changes the document but must not count as a user edit.
    let applying = false;

    // Compartments live for the lifetime of the view; states created later can
    // still reference them.
    const readOnlyCompartment = new Compartment();
    const wrapCompartment = new Compartment();
    const indentCompartment = new Compartment();
    const tabSizeCompartment = new Compartment();

    /** Publishes the active caret to the status bar. */
    function reportCaret(state: EditorState): void {
        if (activePath === null) return;

        const head = state.selection.main.head;
        const line = state.doc.lineAt(head);

        useCaretStore.getState().setCaret({
            path: activePath,
            line: line.number,
            column: columnAt(line.text, head - line.from),
        });
    }

    const listener = EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged || update.focusChanged)
            reportCaret(update.state);

        if (!update.docChanged || activePath === null) return;

        if (!applying) options.onVersion(activePath);

        // Keep the cached state in step with the view, otherwise
        // `snapshotOf(activePath)` — used to flush a tab just before switching
        // away — would describe the text as it was when the tab was activated.
        const cached = slots.get(activePath);
        if (cached !== undefined) cached.state = update.state;

        const runtime = peekRuntime(activePath);
        if (runtime !== undefined) {
            runtime.text = update.state.doc.toString();
            runtime.bytes = runtime.text.length * (runtime.utf16 ? 2 : 1);
        }
    });

    const view = new EditorView({
        state: EditorState.create({ doc: options.initialValue, extensions: [listener] }),
        parent: host,
    });

    // The pane outlives settings changes: re-apply the display facets instead of
    // rebuilding every cached state (which would drop their undo history).
    const unsubscribeConfig = useConfigStore.subscribe(() => {
        if (activePath === null) return;

        const slot = slots.get(activePath);
        if (slot !== undefined) applyDisplay(slot);
    });

    /** Outer scrolling container, when the editor is inside one. */
    function scrollHost(): HTMLElement | null {
        return host.closest<HTMLElement>(".ave-scroll-container__viewport");
    }

    /** Wrap, indentation unit and tab width resolved for one document. */
    type ResolvedDisplay = { wrap: boolean; indent: string; tabSize: number };

    /**
     * Resolves the document's display settings from the configuration.
     *
     * `"auto"` wrap/indent fall back to `slotOptions` — the tier's wrap decision
     * and the indentation detected in the file — so the defaults reproduce the
     * previous behaviour exactly. Sizes are clamped to the ranges the settings
     * panel offers, which keeps a hand-edited `config.json` from producing an
     * unusable editor.
     */
    function resolveDisplay(slotOptions: SlotOptions = {}): ResolvedDisplay {
        const display = useConfigStore.getState().config?.editor;

        const wrapMode = display?.wrapMode ?? "auto";
        const wrap =
            wrapMode === "on" ? true : wrapMode === "off" ? false : slotOptions.wrap !== false;

        const style = display?.indentStyle ?? "auto";
        const kind =
            style === "space" || style === "tab" ? style : (slotOptions.indent ?? "spaces");
        const width = Math.min(Math.max(display?.indentSize ?? TAB_SPACES.length, 1), 16);

        return {
            wrap,
            indent: kind === "tabs" ? "\t" : " ".repeat(width),
            tabSize: Math.min(Math.max(display?.tabSize ?? 4, 1), 16),
        };
    }

    function buildState(text: string, slotOptions: SlotOptions = {}): EditorState {
        const readOnly = slotOptions.readOnly === true;
        const full = slotOptions.full !== false;
        const display = resolveDisplay(slotOptions);

        const base = full
            ? [
                  basicSetup,
                  Prec.high(
                      keymap.of([
                          { key: "Tab", run: insertIndent },
                          { key: "Shift-Tab", run: indentLess },
                      ]),
                  ),
                  indentCompartment.of(indentUnit.of(display.indent)),
                  tabSizeCompartment.of(EditorState.tabSize.of(display.tabSize)),
                  // Matches jump with an eased scroll instead of CodeMirror's
                  // instant one; the plugin cancels it when the user scrolls.
                  search({
                      top: false,
                      createPanel: createAveSearchPanel,
                      scrollToMatch: scrollToMatchSmoothly,
                  }),
                  cancelSearchScroll,
                  trailingViewportSpace,
                  EditorState.readOnly.of(readOnly),
                  EditorView.editable.of(!readOnly),
              ]
            : [
                  lineNumbers(),
                  drawSelection(),
                  EditorState.readOnly.of(true),
                  EditorView.editable.of(false),
              ];

        return EditorState.create({
            doc: text,
            extensions: [
                ...base,
                readOnlyCompartment.of(EditorState.readOnly.of(readOnly)),
                wrapCompartment.of(display.wrap ? EditorView.lineWrapping : []),
                listener,
            ],
        });
    }

    /**
     * Re-applies wrap/indent/tab width to the view from the current
     * configuration, using the given slot's document decisions for `"auto"`.
     *
     * Called on activation (a state created under older settings must not keep
     * them) and whenever the configuration store changes, so the settings panel
     * updates the open document immediately.
     */
    function applyDisplay(slot: CachedSlot): void {
        const display = resolveDisplay(slot.options);

        view.dispatch({
            effects: [
                wrapCompartment.reconfigure(display.wrap ? EditorView.lineWrapping : []),
                indentCompartment.reconfigure(indentUnit.of(display.indent)),
                tabSizeCompartment.reconfigure(EditorState.tabSize.of(display.tabSize)),
            ],
        });
    }

    function slotFor(path: string): CachedSlot | undefined {
        return slots.get(path);
    }

    function createSlot(path: string, text: string, slotOptions: SlotOptions = {}): EditorSlot {
        const state = buildState(text, slotOptions);
        slots.set(path, {
            state,
            scroll: getRuntime(path).scroll,
            bytes: text.length * (getRuntime(path).utf16 ? 2 : 1),
            usedAt: Date.now(),
            options: slotOptions,
        });
        return { kind: "codemirror", path };
    }

    function capture(): EditorSlot | null {
        if (activePath === null) return null;

        const slot = slotFor(activePath);
        if (slot !== undefined) {
            slot.state = view.state;
            slot.scroll = getScroll();
            slot.usedAt = Date.now();
        }

        return { kind: "codemirror", path: activePath };
    }

    function activate(slot: EditorSlot): void {
        const cached = slotFor(slot.path);
        if (cached === undefined) return;

        // `setState` swaps text, selection, undo history and scroll metrics in
        // one transaction; restoring scroll afterwards avoids a visible jump.
        view.setState(cached.state);
        activePath = slot.path;
        cached.usedAt = Date.now();
        reportCaret(view.state);

        // A state built under older settings must follow the current ones.
        applyDisplay(cached);

        // Drop and re-insert so the Map's iteration order tracks recency.
        slots.delete(slot.path);
        slots.set(slot.path, cached);

        if (cached.scroll !== null) {
            const scroll = cached.scroll;
            // Two frames: the first lets CodeMirror measure the new document,
            // the second sets the final scroll offset once heights settle.
            requestAnimationFrame(() => {
                requestAnimationFrame(() => setScroll(scroll));
            });
        }
    }

    function getScroll(): ScrollPosition {
        const outer = scrollHost();
        return {
            top: outer?.scrollTop ?? view.scrollDOM.scrollTop,
            left: outer?.scrollLeft ?? view.scrollDOM.scrollLeft,
        };
    }

    function setScroll(scroll: ScrollPosition): void {
        const outer = scrollHost();
        if (outer !== null) {
            outer.scrollTop = scroll.top;
            outer.scrollLeft = scroll.left;
        }
        view.scrollDOM.scrollTop = scroll.top;
    }

    function buildSnapshot(doc: EditorState["doc"], path: string): DocumentSnapshot {
        const runtime = path === "" ? undefined : peekRuntime(path);
        const version = runtime?.version ?? 0;

        return {
            version,
            length: doc.length,
            forEachChunk: (chunkChars, fn) => {
                let buffer = "";
                let offsetBytes = 0;
                const encoder = new TextEncoder();

                const iter = doc.iter();

                while (!iter.next().done) {
                    buffer += iter.value;

                    if (buffer.length >= chunkChars) {
                        fn(buffer, offsetBytes);
                        offsetBytes += encoder.encode(buffer).length;
                        buffer = "";
                    }
                }

                if (buffer !== "") fn(buffer, offsetBytes);
            },
        };
    }

    function snapshot(): DocumentSnapshot {
        return buildSnapshot(view.state.doc, activePath ?? "");
    }

    function snapshotOf(path: string): DocumentSnapshot | null {
        const cached = slotFor(path);
        return cached === undefined ? null : buildSnapshot(cached.state.doc, path);
    }

    function getText(): string {
        return view.state.doc.toString();
    }

    function replaceAll(text: string): void {
        applying = true;
        try {
            view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: text },
            });
        } finally {
            applying = false;
        }
    }

    function getSelectionText(): string {
        const { state } = view;

        // Every range is copied, like CodeMirror's own copy handler; the join
        // keeps the parts a single clipboard string.
        return state.selection.ranges
            .filter((range) => !range.empty)
            .map((range) => state.sliceDoc(range.from, range.to))
            .join("\n");
    }

    function replaceSelection(text: string): boolean {
        const { state } = view;

        if (state.facet(EditorState.readOnly)) return false;

        view.dispatch(state.replaceSelection(text));
        return true;
    }

    function isEditable(): boolean {
        return !view.state.facet(EditorState.readOnly);
    }

    return {
        getText,
        replaceAll,
        getSelectionText,
        replaceSelection,
        isEditable,
        snapshot,
        snapshotOf,
        createSlot,
        activate,
        capture,
        releaseSlot: (path) => {
            slots.delete(path);
            getRuntime(path).slot = null;
        },
        renameSlot: (from, to) => {
            const cached = slots.get(from);
            if (cached !== undefined) {
                slots.delete(from);
                slots.set(to, cached);
            }
            if (activePath === from) activePath = to;
        },
        getScroll,
        setScroll,
        setCursor: (cursor) => {
            const doc = view.state.doc;
            const line = doc.line(Math.min(Math.max(Math.trunc(cursor.line), 1), doc.lines));
            const offset = Math.min(
                line.from + Math.max(Math.trunc(cursor.column) - 1, 0),
                line.to,
            );

            view.dispatch({
                selection: { anchor: offset },
                effects: EditorView.scrollIntoView(offset, { y: "center" }),
            });
        },
        focus: () => view.focus(),
        openFind: () => {
            openSearchPanel(view);
        },
        closeFind: () => {
            closeSearchPanel(view);
        },
        isFindOpen: () => isSearchPanelOpen(view),
        getCursor: () => {
            const range = view.state.selection.main;
            const line = view.state.doc.lineAt(range.head);
            return { line: line.number, column: columnAt(line.text, range.head - line.from) };
        },
        isFocused: () => view.hasFocus,
        trimCache: (maxCount, maxBytes) => {
            let bytes = 0;
            for (const slot of slots.values()) bytes += slot.bytes;

            while (slots.size > maxCount || (bytes > maxBytes && slots.size > 1)) {
                const victim = [...slots.entries()].find(([path]) => {
                    if (path === activePath) return false;

                    // A dirty tab's buffer only exists in this cache; dropping
                    // it would silently discard edits whose save failed.
                    const runtime = peekRuntime(path);
                    const meta = useDocStore.getState().docs[path];
                    const dirty =
                        runtime !== undefined &&
                        meta !== undefined &&
                        runtime.version > meta.savedVersion;

                    return !dirty;
                });
                if (victim === undefined) break;

                slots.delete(victim[0]);
                bytes -= victim[1].bytes;
                getRuntime(victim[0]).slot = null;
            }
        },
        destroy: () => {
            unsubscribeConfig();
            view.destroy();
            slots.clear();
            activePath = null;
        },
    };
}

AVE_EDITOR_IMPLEMENTATIONS.codemirror = mountCodeMirrorEditor;
