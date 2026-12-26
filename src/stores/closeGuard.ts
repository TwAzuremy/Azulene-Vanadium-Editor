import { create } from "zustand/react";

/**
 * Paths whose close request could not finish because the document still has
 * unsaved changes. Non-modal: the document stays open and the banner in the
 * content area offers the next step.
 */
type CloseGuardState = {
    paths: string[];
    /** Whether the pending request came from closing several tabs at once. */
    batch: boolean;
    add: (paths: readonly string[], batch?: boolean) => void;
    remove: (path: string) => void;
    clear: () => void;
};

export const useCloseGuardStore = create<CloseGuardState>((set) => ({
    paths: [],
    batch: false,
    add: (paths, batch = false) =>
        set((state) => ({
            paths: [...new Set([...state.paths, ...paths])],
            batch: state.batch || batch,
        })),
    remove: (path) =>
        set((state) => {
            const paths = state.paths.filter((item) => item !== path);
            return { paths, batch: paths.length > 1 ? state.batch : false };
        }),
    clear: () => set({ paths: [], batch: false }),
}));
