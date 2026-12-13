import "./ave-editor.scss";
import { useEffect, useRef } from "react";
import { combinedClassName } from "@lib/dom/className.ts";
import { useConfigStore } from "@/stores/config.ts";
import { useContextMenuProvider } from "@/stores/contextMenu.ts";
import {
    AVE_EDITOR_IMPLEMENTATIONS,
    type AveEditorHandle,
    type AveEditorImplementation,
    type AveEditorKind,
} from "./editorImplementation.ts";
import AveEditorMenu from "./AveEditorMenu.tsx";
import "./codeMirrorEditor.ts";

export type { AveEditorKind, AveEditorHandle } from "./editorImplementation.ts";

/**
 * Props of {@link AveEditor}.
 *
 * The document session owns text, tabs and saving. The pane therefore no
 * longer accepts a controlled `value`: it mounts one editor implementation,
 * hands its handle to the caller through {@link AveEditorProps.onReady}, and
 * lets the session create and activate one cached state per document.
 */
export type AveEditorProps = Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "onChange"> & {
    /** Editor implementation to mount. @default "codemirror" */
    editor?: AveEditorKind;

    /** Text the first cached state starts from. @default "" */
    initialValue?: string;

    /**
     * Called with the document path after every edit; the session bumps the
     * runtime version and schedules the autosave.
     */
    onChangeVersion?: (path: string) => void;

    /** Called with the mounted view, or `null` when the pane unmounts. */
    onReady?: (handle: AveEditorHandle | null) => void;
};

/**
 * The shared editor pane: a `<div class="ave-editor">` hosting the
 * implementation named by `editor`.
 *
 * Scrolling is owned by the surrounding `AveScrollContainer`; the pane grows
 * with its document and must not be given a fixed height.
 */
function AveEditor({
    editor = "codemirror",
    initialValue = "",
    onChangeVersion,
    onReady,
    className,
    style,
    ...props
}: AveEditorProps) {
    const hostRef = useRef<HTMLDivElement>(null);
    const implementationRef = useRef<AveEditorImplementation | null>(null);
    const onChangeVersionRef = useRef(onChangeVersion);
    const onReadyRef = useRef(onReady);

    // Display settings are CSS-level (font, gutter) so they follow the
    // configuration live, without touching the mounted CodeMirror view.
    const display = useConfigStore((state) => state.config?.editor);

    // The pane opts into the global menu. The menu itself talks only to the
    // generic handle, so a future editor implementation inherits it by
    // implementing the same selection primitives.
    useContextMenuProvider(
        (context) => context.target.closest(".ave-editor") !== null,
        () => (api) => {
            const handle = implementationRef.current;
            return handle === null ? null : <AveEditorMenu handle={handle} close={api.close} />;
        },
    );

    useEffect(() => {
        onChangeVersionRef.current = onChangeVersion;
        onReadyRef.current = onReady;
    });

    useEffect(() => {
        const host = hostRef.current;
        if (host === null) return;

        const implementation = AVE_EDITOR_IMPLEMENTATIONS[editor](host, {
            initialValue,
            onVersion: (path) => onChangeVersionRef.current?.(path),
        });

        implementationRef.current = implementation;
        onReadyRef.current?.(implementation);

        return () => {
            implementation.destroy();
            implementationRef.current = null;

            // The session must stop calling into a destroyed view: switching
            // to a large-file tab unmounts this pane while tabs stay open.
            onReadyRef.current?.(null);
        };
        // `initialValue` is intentionally mount-only: documents are switched
        // through the handle, not by remounting the pane.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor]);

    return (
        <div
            {...props}
            ref={hostRef}
            className={combinedClassName("ave-editor", className)}
            data-context-menu={"enable"}
            data-line-numbers={String(display?.lineNumbers !== false)}
            data-ligatures={String(display?.ligatures !== false)}
            style={
                {
                    // Undefined values are dropped by React, so the stylesheet
                    // fallbacks apply until the configuration is available.
                    "--editor-font-family": display?.fontFamily,
                    "--editor-font-size":
                        display?.fontSize === void 0 ? undefined : `${display.fontSize}px`,
                    ...style,
                } as React.CSSProperties
            }
        />
    );
}

export default AveEditor;
