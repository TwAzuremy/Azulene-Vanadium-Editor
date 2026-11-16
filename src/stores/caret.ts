import { create } from "zustand";

/** Caret position of the active document, 1-based. */
export type CaretPosition = {
    path: string;
    line: number;
    column: number;
};

type CaretStore = {
    caret: CaretPosition | null;
    setCaret: (caret: CaretPosition | null) => void;
};

/**
 * Caret coordinates reported by the editor for the status bar.
 *
 * The editor updates this on every selection or document change; consumers
 * compare `caret.path` with the active tab, so a stale position from a tab that
 * was switched away from is never displayed.
 */
export const useCaretStore = create<CaretStore>((set) => ({
    caret: null,
    setCaret: (caret) => set({ caret }),
}));
