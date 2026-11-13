import { create } from "zustand/react";

/** Which kind of entry the draft row creates once it is named. */
export type CreateKind = "file" | "folder";

/**
 * The draft row shown while a new entry is being named.
 *
 * The row is added to the tree before the entry exists on disk, mirroring
 * VS Code: the name is edited in place and only a committed name reaches the
 * backend. Its `path` is synthetic — it identifies the row (virtualizer key,
 * focus target) and never names a file.
 */
export type CreateDraft = {
    /** Monotonic id, so re-opening the editor replaces the row instead of reusing it. */
    id: number;

    /** Absolute path of the directory the entry will be created in. */
    parentPath: string;

    kind: CreateKind;

    /** Synthetic row path, derived from `parentPath` and `id`. */
    path: string;
};

type CreateState = {
    /** Pending draft row, or `null` when nothing is being created. */
    draft: CreateDraft | null;

    /** Shows the draft row under `parentPath`; replaces any previous draft. */
    startCreate: (parentPath: string, kind: CreateKind) => void;

    /** Drops the draft without creating anything (empty name, Escape, blur). */
    cancelCreate: () => void;
};

let seq = 0;

/**
 * Builds the synthetic row path.
 *
 * Kept out of the user's namespace by the leading dot and a per-draft id, so a
 * real entry cannot collide with it while the editor is open. Separators follow
 * the parent, which comes from the backend as a native Windows path.
 */
function draftPath(parentPath: string, id: number): string {
    const separator = parentPath.includes("\\") ? "\\" : "/";
    const trimmed = parentPath.endsWith(separator) ? parentPath.slice(0, -1) : parentPath;

    return `${trimmed}${separator}.ave-new-${id}`;
}

export const useCreateStore = create<CreateState>((set) => ({
    draft: null,

    startCreate: (parentPath, kind) => {
        seq += 1;

        set({
            draft: {
                id: seq,
                parentPath,
                kind,
                path: draftPath(parentPath, seq),
            },
        });
    },

    cancelCreate: () => {
        set({ draft: null });
    },
}));
