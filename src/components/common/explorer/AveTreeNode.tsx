import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileEntry } from "@/types/explorer/fs";
import { notification } from "@/stores/notification.ts";
import { useDragStore } from "@/stores/drag.ts";
import {
    containsForbiddenNameCharacter,
    isForbiddenNameCharacter,
    validateEntryName,
} from "@features/explorer/entryName.ts";
import { canMoveEntry, isSamePath, parentFolder } from "@features/explorer/pathUtils.ts";
import FileIcon from "@icons/file.svg?react";
import FolderCloseIcon from "@icons/folder-close.svg?react";
import FolderOpenIcon from "@icons/folder-open.svg?react";
import "./ave-tree-node.scss";

/**
 * How long one "illegal character" warning suppresses the next, in
 * milliseconds. Holding a forbidden key would otherwise queue a notification
 * per keystroke.
 */
const WARNING_INTERVAL = 800;

type AveTreeNodeProps = {
    node: FileEntry;
    /** Nesting level, used to indent the row. */
    depth: number;
    /** Whether this folder's children are currently part of the visible rows. */
    isExpanded: boolean;

    /**
     * Whether this entry's file is the active tab; rendered as `data-active`.
     *
     * Always `false` for folders: they toggle instead of opening a tab.
     */
    active: boolean;

    /**
     * Whether the entry was cut and is waiting to be pasted.
     *
     * Rendered as `data-cut`, which dims the name; copying leaves it unset, so
     * the two clipboard operations stay visually distinct.
     */
    cut?: boolean;

    /** Whether this row is the one being renamed, which unlocks its input. */
    renaming?: boolean;

    /**
     * Whether this row is a draft for a new entry.
     *
     * No filesystem entry exists behind it yet: an empty name abandons the
     * creation (there is no previous name to restore), and a committed name
     * creates the entry in the draft's parent folder.
     */
    creating?: boolean;

    /**
     * Commits a rename. Resolves `true` when the name was accepted; `false`
     * means the input should stay editable (a rejected or failed rename).
     */
    onRename: (node: FileEntry, nextName: string) => Promise<boolean>;

    /** Leaves edit mode without renaming (Escape, unchanged name, blur). */
    onRenameCancel: () => void;

    /** Creates the draft entry; same contract as {@link AveTreeNodeProps.onRename}. */
    onCreate: (nextName: string) => Promise<boolean>;

    /** Drops the draft row without creating anything (Escape, empty name, blur). */
    onCreateCancel: () => void;

    /**
     * Moves an entry into another folder.
     *
     * The row only resolves the destination — the folder itself, or the folder
     * that contains a file the entry was dropped on — and leaves the actual
     * move, overwrite confirmation and refresh to the list.
     */
    onMove: (source: string, destination: string) => void;

    onToggle: (node: FileEntry) => void;
    /** Opens a file entry as a tab; folders toggle instead of opening. */
    onOpen: (node: FileEntry) => void;
};

/**
 * One row of the virtualized tree.
 *
 * Memoized because the virtualizer re-renders the list whenever the visible
 * range changes: a row whose entry, depth, expansion state, active state and
 * toggle callback are unchanged must not re-render just because the range
 * moved.
 *
 * The active state is a `data-active` attribute, mirroring `AveTabItem`: it is
 * written for both states, so a bare `[data-active]` selector would still match
 * an inactive row and is never used.
 *
 * Renaming keeps the name in an `<input>` that is read-only the rest of the
 * time: the row is a display element, but edit mode only needs to unlock it.
 * The same input names a new entry: a draft row is an ordinary row whose entry
 * does not exist on disk yet, so an empty name cancels instead of reverting.
 * While the input is active the row's own click is disabled, so clicking to
 * place the caret cannot open the file in a tab or toggle a folder.
 */
const AveTreeNode = memo(function AveTreeNode({
    node,
    depth,
    isExpanded,
    active,
    cut = false,
    renaming = false,
    creating = false,
    onRename,
    onRenameCancel,
    onCreate,
    onCreateCancel,
    onMove,
    onToggle,
    onOpen,
}: AveTreeNodeProps) {
    // These three icons are the hottest icons in the app, so they are imported
    // eagerly instead of going through AveIcon's lazy/Suspense path. A fast
    // scroll mounts many rows per frame; skipping the lazy wrapper per row
    // keeps that mount cheap.
    const Icon = node.isFolder ? (isExpanded ? FolderOpenIcon : FolderCloseIcon) : FileIcon;

    const { t } = useTranslation();
    const [draft, setDraft] = useState(node.name);
    const inputRef = useRef<HTMLInputElement>(null);

    /** Whether the input is unlocked: renaming an entry or naming a new one. */
    const editing = renaming || creating;

    // The draft must follow the entry's name — both when edit mode starts and
    // when a rename lands — but must not be reset while the user types: the
    // entry's name only changes when a rename succeeds. A creation starts empty.
    useEffect(() => {
        setDraft(creating ? "" : node.name);
    }, [creating, node.name, renaming]);

    /** Whether the row is still editable; read by the blur handler, which may run a render later. */
    const editingRef = useRef(editing);
    editingRef.current = editing;

    /** Set once editing ends, so the blur caused by that end does not commit again. */
    const settledRef = useRef(false);

    /** Guards against Enter and blur committing the same draft. */
    const committingRef = useRef(false);

    /** Timestamp of the last invalid-character warning. */
    const lastWarningRef = useRef(0);

    const warnInvalidName = useCallback(() => {
        const now = Date.now();

        if (now - lastWarningRef.current < WARNING_INTERVAL) return;

        lastWarningRef.current = now;
        notification.warning(t("ave.notification.entry-name.invalid"));
    }, [t]);

    // Enter edit mode: focus the input and preselect the part the user is most
    // likely to change. The extension — dot included — stays out of the
    // selection, unless the name has no stem before the dot (`a.txt` selects
    // `a`; `.gitignore` and extensionless names select everything). A creation
    // starts with an empty field, so there is nothing to preselect.
    useLayoutEffect(() => {
        if (!editing) return;

        settledRef.current = false;
        committingRef.current = false;

        const input = inputRef.current;
        if (input === null) return;

        input.focus();

        if (creating) {
            input.setSelectionRange(0, 0);
            return;
        }

        const dot = node.name.lastIndexOf(".");
        const end = node.isFolder || dot <= 0 ? node.name.length : dot;
        input.setSelectionRange(0, end);
    }, [creating, editing, node.isFolder, node.name]);

    const cancelEditing = useCallback(() => {
        setDraft(creating ? "" : node.name);
        settledRef.current = true;

        if (creating) {
            onCreateCancel();
        } else {
            onRenameCancel();
        }
    }, [creating, node.name, onCreateCancel, onRenameCancel]);

    const commit = useCallback(
        async (keepEditing: boolean) => {
            if (committingRef.current || settledRef.current) return;

            const nextName = draft;

            // Empty names mean different things: a rename restores the entry's
            // previous name, while a creation has nothing to restore and is
            // simply abandoned. A name made only of spaces is visually empty,
            // so it takes the same path instead of raising a warning.
            if (nextName.trim().length === 0) {
                cancelEditing();
                return;
            }

            if (!creating && nextName === node.name) {
                cancelEditing();
                return;
            }

            if (validateEntryName(nextName) !== null) {
                warnInvalidName();

                if (keepEditing) {
                    inputRef.current?.focus();
                } else {
                    cancelEditing();
                }

                return;
            }

            committingRef.current = true;

            // Declared without an initial value: a throw propagates, so the
            // read below only happens after a successful assignment.
            let accepted: boolean;

            try {
                accepted = creating ? await onCreate(nextName) : await onRename(node, nextName);
            } finally {
                committingRef.current = false;
            }

            if (accepted) {
                settledRef.current = true;
                return;
            }

            // The backend rejected the name or the filesystem refused the
            // operation. Enter keeps the input open for a correction; a blur
            // abandons the edit, because the field no longer has the focus.
            if (keepEditing) {
                inputRef.current?.focus();
                inputRef.current?.setSelectionRange(0, nextName.length);
            } else {
                cancelEditing();
            }
        },
        [cancelEditing, creating, draft, node, onCreate, onRename, warnInvalidName],
    );

    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLInputElement>) => {
            if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                void commit(true);
                return;
            }

            if (event.key === "Escape") {
                event.preventDefault();
                cancelEditing();
                return;
            }

            // Printable keys are one character; navigation, Delete and the
            // modifier combinations are longer names and pass through.
            if (event.key.length === 1 && isForbiddenNameCharacter(event.key)) {
                event.preventDefault();
                warnInvalidName();
            }
        },
        [cancelEditing, commit, warnInvalidName],
    );

    const handlePaste = useCallback(
        (event: React.ClipboardEvent<HTMLInputElement>) => {
            // A paste is all-or-nothing: silently stripping the illegal
            // characters would rename the file to something the user did not
            // copy, so the whole paste is refused instead.
            if (containsForbiddenNameCharacter(event.clipboardData.getData("text"))) {
                event.preventDefault();
                warnInvalidName();
            }
        },
        [warnInvalidName],
    );

    const handleChange = useCallback(
        (event: React.ChangeEvent<HTMLInputElement>) => {
            const next = event.currentTarget.value;

            // Catches what a keystroke filter cannot: IME composition and
            // drag-and-drop text. Refusing the change restores the previous
            // draft because the input is controlled.
            if (containsForbiddenNameCharacter(next)) {
                warnInvalidName();
                return;
            }

            setDraft(next);
        },
        [warnInvalidName],
    );

    const handleBlur = useCallback(() => {
        if (settledRef.current || !editingRef.current) return;

        void commit(false);
    }, [commit]);

    // Drag state comes from the store, not from props: rows are virtualized, so
    // a prop would re-render every row on every hovered row, and a scrolled-away
    // row would lose the drag. Boolean selectors keep the re-renders to the two
    // rows that visibly change.
    const dragging = useDragStore(
        (state) => state.draggingPath !== null && isSamePath(state.draggingPath, node.path),
    );

    const dropTarget = useDragStore(
        (state) =>
            state.target !== null &&
            state.target.path !== null &&
            isSamePath(state.target.path, node.path),
    );

    // The row is the drag source: its absolute path travels in a custom MIME
    // type, and `text/plain` keeps the payload recognisable if it ever leaves
    // the app.
    const handleDragStart = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
            event.stopPropagation();
            event.dataTransfer.setData("application/x-ave-entry", node.path);
            event.dataTransfer.setData("text/plain", node.path);
            event.dataTransfer.effectAllowed = "move";
            useDragStore.getState().startDrag(node.path);
        },
        [node.path],
    );

    const handleDragOver = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
            const source = useDragStore.getState().draggingPath;
            if (source === null) return;

            // A file is not a container: dropping onto one means "its folder".
            const destination = node.isFolder ? node.path : parentFolder(node.path);
            if (!canMoveEntry(source, destination)) return;

            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";

            const current = useDragStore.getState().target;
            if (current === null || current.path !== node.path) {
                useDragStore.getState().hover({ path: node.path });
            }
        },
        [node.isFolder, node.path],
    );

    const handleDragLeave = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
            // Moving between the row's own children is not leaving the row.
            const next = event.relatedTarget;
            if (next instanceof Node && event.currentTarget.contains(next)) return;

            const current = useDragStore.getState().target;
            if (current !== null && current.path === node.path) {
                useDragStore.getState().hover(null);
            }
        },
        [node.path],
    );

    const handleDrop = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
            const source =
                useDragStore.getState().draggingPath ??
                (event.dataTransfer.getData("application/x-ave-entry") || null);
            if (source === null) return;

            const destination = node.isFolder ? node.path : parentFolder(node.path);
            if (!canMoveEntry(source, destination)) return;

            event.preventDefault();
            event.stopPropagation();
            useDragStore.getState().endDrag();
            onMove(source, destination);
        },
        [node.isFolder, node.path, onMove],
    );

    const handleDragEnd = useCallback(() => {
        useDragStore.getState().endDrag();
    }, []);

    return (
        <div
            className={"node-container"}
            title={node.path}
            data-cut={cut || undefined}
            data-dragging={dragging || undefined}
            data-drop-target={dropTarget || undefined}
            draggable={!editing}
            onDragStart={editing ? undefined : handleDragStart}
            onDragEnd={handleDragEnd}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
        >
            <div
                className={`explorer-${node.isFolder ? "folder" : "file"}`}
                data-active={String(active)}
                style={{
                    paddingLeft: `calc(var(--space-2) + ${depth} * var(--space-3))`,
                }}
                // Editing must not open the file: placing the caret inside the
                // input would otherwise add it to the tab bar.
                onClick={
                    editing ? undefined : node.isFolder ? () => onToggle(node) : () => onOpen(node)
                }
            >
                <Icon className={"ave-icon ave-icon__size--small"} />
                <input
                    ref={inputRef}
                    type={"text"}
                    className={"node-name"}
                    value={editing ? draft : node.name}
                    readOnly={!editing}
                    // Never a tab stop: the field is a label unless the row is
                    // being renamed, and edit mode focuses it programmatically.
                    tabIndex={-1}
                    spellCheck={false}
                    autoComplete={"off"}
                    onClick={(event) => {
                        if (editing) event.stopPropagation();
                    }}
                    onKeyDown={editing ? handleKeyDown : undefined}
                    onPaste={editing ? handlePaste : undefined}
                    onChange={handleChange}
                    onBlur={handleBlur}
                />
            </div>
        </div>
    );
});

export default AveTreeNode;
