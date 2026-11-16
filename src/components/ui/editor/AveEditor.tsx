import "./ave-editor.scss";
import React, { useEffect, useRef } from "react";
import { combinedClassName } from "@lib/dom/className.ts";
import {
    AVE_EDITOR_IMPLEMENTATIONS,
    type AveEditorImplementation,
    type AveEditorKind,
} from "./editorImplementation.ts";

export type { AveEditorKind } from "./editorImplementation.ts";

/**
 * Props of {@link AveEditor}. Native `<div>` attributes are forwarded to the
 * mount point, with three exceptions: `className` is **merged** with
 * `ave-editor`, and `children` and the DOM `onChange` are dropped — the mounted
 * editor owns everything below the mount point, and text changes are reported
 * through {@link AveEditorProps.onChange} instead.
 *
 * The wrapper is controlled: pass `value` and write it back from `onChange`.
 * Ignoring `onChange` leaves the editor effectively uncontrolled — typed text
 * stays in the view and is only replaced when a new `value` arrives.
 */
export type AveEditorProps = Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "onChange"> & {
    /**
     * Which editor implementation mounts in the pane, from
     * {@link AVE_EDITOR_IMPLEMENTATIONS}. Callers pick it per document — a
     * future Markdown tab and a source tab may mount different editors — while
     * the pane, the `value`/`onChange` contract and the surrounding scroll
     * container stay the same. Switching the prop unmounts one implementation
     * and mounts the other with the current `value`.
     *
     * @default "codemirror"
     */
    editor?: AveEditorKind;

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
     * only writer, a document is small, and pushing editor transaction
     * bookkeeping into every caller would leak the editor's internals.
     */
    onChange?: (value: string) => void;
};

/**
 * The shared editor pane: a `<div class="ave-editor">` hosting the
 * implementation named by `editor`.
 *
 * `AveEditor` itself owns only the pane, the controlled `value`/`onChange`
 * contract and the mount lifecycle; the editing surface, its DOM and its
 * extension set live in an {@link AveEditorImplementation} selected from
 * {@link AVE_EDITOR_IMPLEMENTATIONS}. That split is what lets a document pick
 * its editor — CodeMirror today, something else later — without the component
 * growing a branch per library.
 *
 * The pane is sized by `ave-editor.scss`: the editor grows with its document
 * and the surrounding scroll container owns the scrolling, so the wrapper must
 * not impose a fixed height — a flexible (`flex: 1`) column slot is enough.
 */
function AveEditor({
    editor = "codemirror",
    value = "",
    onChange,
    className,
    ...props
}: AveEditorProps) {
    const hostRef = useRef<HTMLDivElement>(null);

    /** The mounted editor, or `null` before mount and after unmount. */
    const implementationRef = useRef<AveEditorImplementation | null>(null);

    /**
     * Callback of the latest render, read by the listener installed at mount.
     * The implementation survives renders, so re-registering the listener on
     * every render is not an option.
     */
    const onChangeRef = useRef(onChange);

    /** `value` of the latest render; a mount reads it because effects are async. */
    const valueRef = useRef(value);

    // The implementation registered its listener at mount, so it must not close
    // over the first `onChange` — otherwise callers that inline the callback
    // would report edits to a stale closure forever. `valueRef` is refreshed
    // here too: remounting on a kind switch or after a StrictMode cycle must
    // start from the latest document, not from the first render's.
    useEffect(() => {
        onChangeRef.current = onChange;
        valueRef.current = value;
    });

    useEffect(() => {
        const host = hostRef.current;
        if (host === null) return;

        const implementation = AVE_EDITOR_IMPLEMENTATIONS[editor](host, {
            value: valueRef.current,
            onChange: (next) => onChangeRef.current?.(next),
        });

        implementationRef.current = implementation;

        // Switching `editor` replaces the implementation instead of stacking a
        // second one in the pane, so the previous one has to go first — and a
        // destroyed view must not be written to through the stale handle.
        return () => {
            implementation.destroy();
            implementationRef.current = null;
        };
    }, [editor]);

    // Syncs an external document into the mounted editor. The implementation
    // compares the text first, which keeps the echo of our own `onChange` from
    // replacing the buffer — and moving the cursor to the start — after every
    // keystroke.
    useEffect(() => {
        implementationRef.current?.setValue(value);
    }, [value]);

    return <div {...props} ref={hostRef} className={combinedClassName("ave-editor", className)} />;
}

export default AveEditor;
