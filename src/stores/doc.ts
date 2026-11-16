import { create } from "zustand/react";
import type { DocMeta } from "@type/editor/doc.ts";

/**
 * Open-document metadata, keyed by absolute path.
 *
 * Text and editor state deliberately live outside zustand: they change at
 * keystroke rate and can be megabytes wide, so keeping them here would turn
 * every edit into a store-wide notification. Components subscribe to the small
 * fields they render — phase, save state, mode — through selectors.
 */
type DocStore = {
    docs: Record<string, DocMeta>;

    /** Adds the document if it is missing and returns its current metadata. */
    ensure: (meta: DocMeta) => DocMeta;

    /** Merges `patch` into an existing document; no-op for unknown paths. */
    patch: (path: string, patch: Partial<DocMeta>) => void;

    /** Drops the document; callers must release the editor state separately. */
    forget: (path: string) => void;

    /** Drops every document, e.g. when the workspace changes. */
    clear: () => void;
};

export const useDocStore = create<DocStore>((set, get) => ({
    docs: {},

    ensure: (meta) => {
        const existing = get().docs[meta.path];
        if (existing !== undefined) return existing;

        set((state) => ({ docs: { ...state.docs, [meta.path]: meta } }));
        return meta;
    },

    patch: (path, patch) => {
        set((state) => {
            const current = state.docs[path];
            if (current === undefined) return state;

            return { docs: { ...state.docs, [path]: { ...current, ...patch } } };
        });
    },

    forget: (path) => {
        set((state) => {
            if (state.docs[path] === undefined) return state;

            const next = { ...state.docs };
            delete next[path];
            return { docs: next };
        });
    },

    clear: () => set({ docs: {} }),
}));

/** Selector for one document; returns `undefined` when it is not open. */
export const selectDoc =
    (path: string | null) =>
    (state: DocStore): DocMeta | undefined =>
        path === null ? undefined : state.docs[path];

/** Selector for how many documents are mid-load (used to cap concurrency). */
export const selectLoadingCount = (state: DocStore): number =>
    Object.values(state.docs).filter((doc) => doc.phase === "opening" || doc.phase === "loading")
        .length;

/** Selector for every dirty document, used before exit and workspace changes. */
export const selectDirtyPaths = (state: DocStore): string[] =>
    Object.values(state.docs)
        .filter((doc) => doc.saveState !== "clean" && !doc.readOnly)
        .map((doc) => doc.path);
