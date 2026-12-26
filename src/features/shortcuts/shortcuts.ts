import type { KeymapConfig } from "@/bindings.ts";
import { useConfigStore } from "@/stores/config.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { closeDocument, saveActiveDocument, toggleFind } from "@features/editor/session.ts";
import { undoLastDeletion } from "@features/explorer/undoDelete.ts";

/**
 * Modifier `KeyboardEvent.code` values. A binding stores these as ordinary
 * codes, so the matcher classifies them instead of treating one as the key.
 */
const MODIFIER_CODES: ReadonlySet<string> = new Set([
    "ControlLeft",
    "ControlRight",
    "ShiftLeft",
    "ShiftRight",
    "AltLeft",
    "AltRight",
    "MetaLeft",
    "MetaRight",
]);

/**
 * Whether `keys` contains a modifier that makes the chord a real shortcut
 * (Ctrl, Alt or Meta — Shift alone is not one).
 *
 * Used by the settings panel to refuse a bare-key binding that would fire while
 * typing.
 */
export function hasPrimaryModifier(keys: readonly string[]): boolean {
    return keys.some(
        (code) =>
            code === "ControlLeft" ||
            code === "ControlRight" ||
            code === "AltLeft" ||
            code === "AltRight" ||
            code === "MetaLeft" ||
            code === "MetaRight",
    );
}

/**
 * Whether `event` is exactly the chord described by `binding`.
 *
 * Both the modifier set and the single main key must match exactly: `Ctrl+S`
 * does not fire on `Ctrl+Shift+S`, and a binding without Ctrl does not fire on a
 * `Ctrl` chord. A binding with no main key (modifiers only) or with two main
 * keys never matches.
 */
export function matchesBinding(
    event: KeyboardEvent,
    binding: readonly string[] | undefined,
): boolean {
    if (binding === undefined || binding.length === 0) return false;

    let ctrl = false;
    let shift = false;
    let alt = false;
    let meta = false;
    let code: string | null = null;

    for (const item of binding) {
        if (MODIFIER_CODES.has(item)) {
            switch (item) {
                case "ControlLeft":
                case "ControlRight":
                    ctrl = true;
                    break;
                case "ShiftLeft":
                case "ShiftRight":
                    shift = true;
                    break;
                case "AltLeft":
                case "AltRight":
                    alt = true;
                    break;
                default:
                    meta = true;
            }
            continue;
        }

        // More than one non-modifier key is not representable by a single chord.
        if (code !== null) return false;
        code = item;
    }

    if (code === null) return false;

    return (
        event.code === code &&
        event.ctrlKey === ctrl &&
        event.shiftKey === shift &&
        event.altKey === alt &&
        event.metaKey === meta
    );
}

/**
 * Moves the active tab by `delta`, wrapping around the ends.
 *
 * Switching tabs is what activates a document; the content area reacts to the
 * store change and flushes the previous tab before showing the next one.
 */
function activateRelative(delta: number): void {
    const { tabs, activeTabId, activateFileTab } = useFileTabStore.getState();

    if (tabs.length < 2) return;

    const index = tabs.findIndex((tab) => tab.id === activeTabId);
    const next = (index + delta + tabs.length) % tabs.length;

    activateFileTab(tabs[next].id);
}

/** Activates the tab at `index`, clamped to the last one (Ctrl+9 means last). */
function activateIndex(index: number): void {
    const { tabs, activateFileTab } = useFileTabStore.getState();

    if (tabs.length === 0) return;

    activateFileTab(tabs[Math.min(index, tabs.length - 1)].id);
}

/** Stops the webview's own handling of a chord the editor just consumed. */
function consume(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
}

/**
 * Whether the keyboard context is the explorer sidebar.
 *
 * Clicking a tree row focuses the sidebar itself (rows are not tab stops), so
 * checking the active element covers both the sidebar and its inline inputs.
 */
function isSidebarFocused(): boolean {
    const active = document.activeElement;
    return active instanceof HTMLElement && active.closest(".ave-sidebar") !== null;
}

/**
 * Whether a Ctrl+Z belongs to an editable control rather than to the sidebar.
 * Text undo in a rename/create field must keep working normally.
 */
function isEditable(element: Element | null): boolean {
    if (!(element instanceof HTMLElement)) return false;
    return (
        element.isContentEditable ||
        element.closest("input, textarea, select, [contenteditable='true']") !== null
    );
}

/**
 * Installs the editor's window-level shortcuts.
 *
 * The handler runs in the capture phase so a focused CodeMirror view cannot
 * swallow them, and `preventDefault` stops the webview's own handling (Ctrl+Tab
 * focus traversal, Ctrl+S save page). Bindings come from the configuration
 * (`keymap`), read at event time so a settings change applies without
 * re-installing the listener; `Ctrl+1`–`Ctrl+9` tab activation stays built in.
 *
 * Shortcuts with a side effect (save, close) ignore auto-repeat, while tab
 * cycling repeats.
 */
export function installShortcuts(): () => void {
    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.defaultPrevented) return;

        const keymap: KeymapConfig | undefined = useConfigStore.getState().config?.keymap;

        // Delete undo is deliberately a sidebar-only gesture: while the editor
        // or a field is focused, Ctrl+Z keeps its normal text-undo meaning.
        if (
            isSidebarFocused() &&
            !isEditable(document.activeElement) &&
            event.ctrlKey &&
            !event.shiftKey &&
            !event.altKey &&
            !event.metaKey &&
            event.code === "KeyZ"
        ) {
            consume(event);
            if (!event.repeat) void undoLastDeletion();
            return;
        }

        if (matchesBinding(event, keymap?.find)) {
            if (event.repeat) return;

            consume(event);
            toggleFind();
            return;
        }

        if (matchesBinding(event, keymap?.save)) {
            consume(event);

            if (!event.repeat) void saveActiveDocument();
            return;
        }

        if (matchesBinding(event, keymap?.closeTab)) {
            if (event.repeat) return;

            consume(event);

            const active = useFileTabStore.getState().activeTabId;
            if (active !== null) void closeDocument(active);
            return;
        }

        if (matchesBinding(event, keymap?.nextTab)) {
            consume(event);
            activateRelative(1);
            return;
        }

        if (matchesBinding(event, keymap?.previousTab)) {
            consume(event);
            activateRelative(-1);
            return;
        }

        // Tab activation by position is not part of the keymap: nine separate
        // bindings would bloat the settings panel for a rarely changed gesture.
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

        const key = event.key.toLowerCase();

        if (/^[1-9]$/.test(key)) {
            consume(event);
            activateIndex(Number(key) - 1);
        }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });

    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
}
