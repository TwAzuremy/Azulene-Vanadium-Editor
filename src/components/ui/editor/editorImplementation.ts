import { mountCodeMirrorEditor } from "./codeMirrorEditor.ts";

/**
 * Editor implementation selected by the `editor` prop of `AveEditor`.
 *
 * A closed union rather than a free-form string: {@link AVE_EDITOR_IMPLEMENTATIONS}
 * is a `Record` over it, so a new kind does not compile until its implementation
 * is registered as well.
 */
export type AveEditorKind = "codemirror";

/** Initial document state handed to an implementation when it mounts. */
export interface AveEditorImplementationOptions {
    /** Text the editor starts with; later `value` changes arrive through `setValue`. */
    value: string;

    /** Called with the whole document after every edit. */
    onChange: (value: string) => void;
}

/**
 * A mounted editor, as seen by `AveEditor`. The handle is what keeps the
 * component free of any editor-specific types: everything below this interface
 * belongs to the implementation.
 */
export interface AveEditorImplementation {
    /**
     * Replaces the document.
     *
     * Implementations must ignore a value equal to the current text: the
     * component feeds back the echo of its own `onChange`, and replacing the
     * identical buffer would drop the cursor, the selection and the undo history
     * after every keystroke.
     */
    setValue(value: string): void;

    /** Releases the editor's DOM, observers, timers and listeners. */
    destroy(): void;
}

/**
 * Mounts an implementation under `host`.
 *
 * Implementations render into the host instead of returning JSX for two
 * reasons: the editor libraries own their DOM imperatively (CodeMirror's
 * `EditorView` builds and destroys it), and a handle keeps the wrapper's DOM
 * flat — the `ave-editor` pane *is* the host, so no implementation needs an
 * extra element that would have to re-learn the pane's flex sizing.
 */
export type AveEditorMount = (
    host: HTMLElement,
    options: AveEditorImplementationOptions,
) => AveEditorImplementation;

/**
 * Every mountable editor, keyed by {@link AveEditorKind}. Adding an editor
 * means adding a kind to the union above, a module exporting an
 * {@link AveEditorMount}, and one entry here.
 */
export const AVE_EDITOR_IMPLEMENTATIONS: Record<AveEditorKind, AveEditorMount> = {
    codemirror: mountCodeMirrorEditor,
};
