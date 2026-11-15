import "./ave-editor.scss";
import React, { useEffect, useRef } from "react";
import { basicSetup, EditorView } from "codemirror";
import { combinedClassName } from "@lib/dom/className.ts";
import { scrollCursorIntoView } from "./scrollCursorIntoView.ts";

/**
 * Props of {@link AveEditor}. Native `<div>` attributes are forwarded to the
 * mount point, with three exceptions: `className` is **merged** with
 * `ave-editor`, and `children` and the DOM `onChange` are dropped — CodeMirror
 * owns everything below the mount point, and text changes are reported through
 * {@link AveEditorProps.onChange} instead.
 *
 * The wrapper is controlled: pass `value` and write it back from `onChange`.
 * Ignoring `onChange` leaves the editor effectively uncontrolled — typed text
 * stays in the view and is only replaced when a new `value` arrives.
 */
export type AveEditorProps = Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "onChange"> & {
    /**
     * Document text to edit. Changing it replaces the whole buffer, so it is
     * meant to be plain state, not a mirror of a second source of truth — every
     * replacement drops the cursor, the selection and the undo history.
     *
     * @default ""
     */
    value?: string;

    /**
     * Called with the whole document after every edit.
     *
     * A keystroke reports the full text rather than a diff: the editor is the
     * only writer, a document is small, and pushing CodeMirror transaction
     * bookkeeping into every caller would leak the editor's internals.
     */
    onChange?: (value: string) => void;
};

/**
 * A minimal CodeMirror 6 text editor.
 *
 * One {@link EditorView} is created on mount and kept for the component's
 * lifetime, because CodeMirror owns the DOM below the mount point and React
 * never re-renders it. The extension set is the stock `basicSetup` from the
 * `codemirror` meta package — line numbers, history, search keymap, bracket
 * matching, autocompletion, active-line highlighting — plus line wrapping,
 * which keeps a single narrow document pane free of a horizontal scrollbar.
 *
 * No language extension is configured, so the buffer is a plain text document:
 * nothing is highlighted, and the default highlight style that `basicSetup`
 * carries never matches anything. File-backed tabs can add a language later
 * through `@codemirror/language-data`, for example by appending
 * `LanguageDescription.matchFilename(languages, path)?.load()` to the
 * extensions once the tab's path is known; keeping that decision out of this
 * component is what makes the text default explicit.
 *
 * The pane is sized by `ave-editor.scss`: the editor grows with its document
 * and the surrounding scroll container owns the scrolling, so the wrapper must
 * not impose a fixed height — a flexible (`flex: 1`) column slot is enough.
 */
function AveEditor({ value = "", onChange, className, ...props }: AveEditorProps) {
    const hostRef = useRef<HTMLDivElement>(null);

    /** The mounted view, or `null` before mount and after unmount. */
    const viewRef = useRef<EditorView | null>(null);

    /** Callback of the latest render, read by the listener installed once at mount. */
    const onChangeRef = useRef(onChange);

    /** Text the view is created with; `value` changes after mount are synced by an effect. */
    const initialValueRef = useRef(value);

    // The view survives renders, so the listener it registered must not close
    // over the first `onChange` — otherwise callers that inline the callback
    // would report edits to a stale closure forever.
    useEffect(() => {
        onChangeRef.current = onChange;
    });

    useEffect(() => {
        const host = hostRef.current;
        if (host === null) return;

        const view = new EditorView({
            doc: initialValueRef.current,
            parent: host,
            extensions: [
                basicSetup,
                EditorView.lineWrapping,
                EditorView.updateListener.of((update) => {
                    if (update.docChanged) onChangeRef.current?.(update.state.doc.toString());

                    // The scroll container, not the editor's own scroller, owns
                    // scrolling. CodeMirror only asks for a scroll when an update
                    // requests it; a paste or a programmatic dispatch can move the
                    // cursor out of sight without one, so reveal it explicitly
                    // after the view has measured the new layout.
                    if (!update.docChanged && !update.selectionSet) return;
                    const view = update.view;
                    window.requestAnimationFrame(() => scrollCursorIntoView(view));
                }),
            ],
        });

        viewRef.current = view;

        // CodeMirror appended its DOM under the host, so leaving the view alive
        // after unmount would keep its observers, timers and listeners around.
        return () => {
            view.destroy();
            viewRef.current = null;
        };
    }, []);

    // Syncs an external document into the view. Comparing the text first keeps
    // the echo of our own `onChange` from replacing the buffer — and moving the
    // cursor to the start — after every keystroke.
    useEffect(() => {
        const view = viewRef.current;
        if (view === null) return;

        const doc = view.state.doc;
        if (doc.toString() === value) return;

        view.dispatch({ changes: { from: 0, to: doc.length, insert: value } });
    }, [value]);

    return <div {...props} ref={hostRef} className={combinedClassName("ave-editor", className)} />;
}

export default AveEditor;
