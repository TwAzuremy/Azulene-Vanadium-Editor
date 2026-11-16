import { basicSetup, EditorView } from "codemirror";
import type {
    AveEditorImplementation,
    AveEditorImplementationOptions,
} from "./editorImplementation.ts";
import { scrollCursorIntoView } from "./scrollCursorIntoView.ts";

/**
 * Mounts the CodeMirror 6 implementation under `host`.
 *
 * One {@link EditorView} is created per mount and kept for the mount's
 * lifetime, because CodeMirror owns the DOM below the host and React never
 * re-renders it; `destroy` tears it down again. The extension set is the stock
 * `basicSetup` from the `codemirror` meta package — line numbers, history,
 * search keymap, bracket matching, autocompletion, active-line highlighting —
 * plus line wrapping, which keeps a single narrow document pane free of a
 * horizontal scrollbar.
 *
 * No language extension is configured, so the buffer is a plain text document:
 * nothing is highlighted, and the default highlight style that `basicSetup`
 * carries never matches anything. File-backed tabs can add a language later
 * through `@codemirror/language-data`, for example by appending
 * `LanguageDescription.matchFilename(languages, path)?.load()` to the
 * extensions once the tab's path is known; keeping that decision out of the
 * component is what makes the text default explicit.
 */
export function mountCodeMirrorEditor(
    host: HTMLElement,
    options: AveEditorImplementationOptions,
): AveEditorImplementation {
    const view = new EditorView({
        doc: options.value,
        parent: host,
        extensions: [
            basicSetup,
            EditorView.lineWrapping,
            EditorView.updateListener.of((update) => {
                if (update.docChanged) options.onChange(update.state.doc.toString());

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

    return {
        setValue(value) {
            const doc = view.state.doc;
            if (doc.toString() === value) return;

            view.dispatch({ changes: { from: 0, to: doc.length, insert: value } });
        },

        // CodeMirror appended its DOM under the host, so leaving the view alive
        // after unmount would keep its observers, timers and listeners around.
        destroy() {
            view.destroy();
        },
    };
}
