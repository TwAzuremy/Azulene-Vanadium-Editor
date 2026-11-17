import { create } from "zustand/react";
import { log } from "@/log/log.ts";
import { isPathInside, isSamePath, pathKey, rebasePath } from "@features/explorer/pathUtils.ts";

/**
 * One open file tab.
 *
 * Tabs are identified by the file's absolute path: opening the same file twice
 * reuses its tab, and two files that happen to share a name (a `package.json`
 * in two folders) get separate tabs. The path is also what the footer
 * breadcrumb resolves against the workspace root.
 */
export type FileTab = {
    /** Absolute path of the file; also the tab's stable identifier. */
    id: string;

    /** File name shown in the tab. */
    name: string;

    /** Absolute path of the file, as reported by the explorer. */
    path: string;
};

/**
 * Store state and actions. Not exported: use {@link useFileTabStore}.
 */
type FileTabStore = {
    /** Open tabs, in the order they were opened. */
    tabs: FileTab[];

    /** Id of the active tab, or `null` while no tab is open. */
    activeTabId: string | null;

    /**
     * Opens the file at `path` as a tab and makes it active.
     *
     * Existing tabs are reused rather than duplicated, and opening a file is
     * what should show it, so the active tab always follows this call.
     */
    openFileTab: (path: string, name: string) => void;

    /** Makes an already open tab the active one. */
    activateFileTab: (id: string) => void;

    /**
     * Moves the tab `id` to `index`, counted without it.
     *
     * `index` is the position the tab ends up at, which is also how the tab bar
     * describes a drop: the slot is a place between the other tabs, so a slot
     * of `0` puts the tab first and a slot equal to the number of the other
     * tabs puts it last. The active tab is untouched — reordering does not
     * change which file is open.
     */
    moveFileTab: (id: string, index: number) => void;

    /**
     * Closes the tab with `id`.
     *
     * Closing the active tab hands over to the next one, or to the previous
     * when the closed tab was the last, so the bar never ends up with tabs but
     * none of them active.
     */
    closeFileTab: (id: string) => void;

    /**
     * Closes every tab and clears the active one.
     *
     * Used when the explorer switches to another workspace: the tabs belong to
     * the workspace that opened them, and keeping them would leave the bar and
     * the breadcrumb pointing at paths the new workspace does not list.
     */
    closeAllFileTabs: () => void;

    /**
     * Rebases every tab that points at `path` or sits inside it onto
     * `nextPath`, after a rename.
     *
     * The renamed entry's own tab also takes `name`; tabs inside a renamed
     * folder keep their file name, only their prefix changes. The active tab
     * follows the same rewrite, so the tab bar and the breadcrumb never point
     * at a path that no longer exists.
     */
    renamePath: (path: string, nextPath: string, name: string) => void;

    /**
     * Closes every tab that points at `path` or sits inside it, after a delete.
     *
     * Uses {@link closeFileTab} one by one so the active tab still falls back to a
     * neighbour instead of leaving the bar with tabs but no active one.
     */
    removePath: (path: string) => void;
};

/**
 * Zustand store for the file tabs rendered by the file tab bar.
 *
 * Kept outside the tree because the explorer (sidebar) opens tabs while the
 * file tab bar (content) renders and activates them; both live in different
 * branches of the layout.
 *
 * State fields keep the short `tab` wording: every tab here is a file tab.
 */
export const useFileTabStore = create<FileTabStore>((set, get) => ({
    tabs: [],
    activeTabId: null,

    openFileTab: (path, name) => {
        // Paths from different surfaces can disagree about the separators (the
        // breadcrumb lists with `/`, the explorer with `\`), so the reuse check
        // compares the normalized form rather than the raw string.
        const existing = get().tabs.find((tab) => isSamePath(tab.path, path));

        if (existing) {
            log.debug("Reusing the open tab for", path, "and activating it.");
            set({ activeTabId: existing.id });
            return;
        }

        log.debug("Opening a tab:", name, "at", path);
        set((state) => ({
            tabs: [...state.tabs, { id: path, name, path }],
            activeTabId: path,
        }));
    },

    activateFileTab: (id) => {
        log.debug("Activating the tab:", id);
        set({ activeTabId: id });
    },

    moveFileTab: (id, index) => {
        const { tabs } = get();
        const from = tabs.findIndex((tab) => tab.id === id);

        if (from === -1) {
            log.warn("Ignoring a move request for an unknown tab:", id);
            return;
        }

        const nextTabs = [...tabs];
        const [tab] = nextTabs.splice(from, 1);

        // The slot counts only the other tabs, and a tab dropped past the end
        // belongs at the end rather than nowhere.
        const to = Math.max(0, Math.min(index, nextTabs.length));

        if (to === from) {
            log.debug("Ignoring a move request that would not reorder:", id);
            return;
        }

        nextTabs.splice(to, 0, tab);
        log.debug("Moving the tab:", id, "from", from, "to", to);
        set({ tabs: nextTabs });
    },

    closeFileTab: (id) => {
        const { tabs, activeTabId } = get();
        const index = tabs.findIndex((tab) => tab.id === id);

        if (index === -1) {
            log.warn("Ignoring a close request for an unknown tab:", id);
            return;
        }

        const nextTabs = tabs.filter((tab) => tab.id !== id);

        // Closing an inactive tab leaves the active one alone.
        if (activeTabId !== id) {
            log.debug("Closing the inactive tab:", id);
            set({ tabs: nextTabs });
            return;
        }

        const nextActive = nextTabs[index] ?? nextTabs[index - 1] ?? null;
        log.debug("Closing the active tab:", id, "next active tab:", nextActive?.id ?? "none");
        set({ tabs: nextTabs, activeTabId: nextActive?.id ?? null });
    },

    closeAllFileTabs: () => {
        if (get().tabs.length === 0) return;

        log.debug("Closing every tab for a workspace change.");
        set({ tabs: [], activeTabId: null });
    },

    renamePath: (path, nextPath, name) => {
        const { tabs, activeTabId } = get();

        // Renaming a folder can make a tab collide with one already open (a
        // case-only rename, or a folder renamed onto one of its own entries):
        // keep one tab per path identity, preferring the renamed entry.
        const nextTabs: FileTab[] = [];
        const byPath = new Map<string, number>();

        for (const tab of tabs) {
            const rebased = rebasePath(tab.path, path, nextPath);
            const next =
                rebased === tab.path
                    ? tab
                    : {
                          id: rebased,
                          path: rebased,
                          name: isSamePath(tab.path, path) ? name : tab.name,
                      };

            if (next !== tab) log.debug("Rebasing the tab:", tab.path, "->", rebased);

            const key = pathKey(next.id);
            const existing = byPath.get(key);

            if (existing === void 0) {
                byPath.set(key, nextTabs.length);
                nextTabs.push(next);
            } else {
                log.debug("Dropping a tab that now duplicates:", next.id);
                nextTabs[existing] = next;
            }
        }

        set({
            tabs: nextTabs,
            activeTabId: activeTabId === null ? null : rebasePath(activeTabId, path, nextPath),
        });
    },

    removePath: (path) => {
        const ids = get()
            .tabs.filter((tab) => isSamePath(tab.path, path) || isPathInside(tab.path, path))
            .map((tab) => tab.id);

        for (const id of ids) {
            get().closeFileTab(id);
        }
    },
}));
