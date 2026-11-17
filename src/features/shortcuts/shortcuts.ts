import { useFileTabStore } from "@/stores/fileTab.ts";
import { closeDocument, saveActiveDocument } from "@features/editor/session.ts";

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

/**
 * Installs the editor's window-level shortcuts.
 *
 * The handler runs in the capture phase so a focused CodeMirror view cannot
 * swallow Ctrl+Tab or Ctrl+W, and `preventDefault` stops the webview's own
 * Ctrl+Tab focus traversal. Shortcuts that are safe to repeat (tab cycling)
 * keep their repeat, while ones with a side effect (save, close) ignore it.
 */
export function installShortcuts(): () => void {
    const onKeyDown = (event: KeyboardEvent): void => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

        const key = event.key.toLowerCase();

        if (key === "s" && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();

            if (!event.repeat) void saveActiveDocument();
            return;
        }

        if (key === "w" && !event.shiftKey) {
            if (event.repeat) return;

            event.preventDefault();
            event.stopPropagation();

            const active = useFileTabStore.getState().activeTabId;
            if (active !== null) void closeDocument(active);
            return;
        }

        if (key === "tab" || key === "pagedown" || key === "pageup") {
            event.preventDefault();
            event.stopPropagation();

            activateRelative(key === "pageup" || event.shiftKey ? -1 : 1);
            return;
        }

        if (/^[1-9]$/.test(key)) {
            event.preventDefault();
            event.stopPropagation();

            activateIndex(Number(key) - 1);
        }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });

    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
}
