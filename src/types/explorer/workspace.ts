import type { FileEntry } from "@/types/explorer/fs.ts";

/** A directory opened in the explorer together with its root listing. */
export type Workspace = {
    path: string;
    name: string;
    entries: FileEntry[];
};

/** One workspace remembered in the history panel. */
export type WorkspaceHistoryEntry = {
    path: string;
    name: string;
};

/** Expansion state for one directory, keyed by its absolute path. */
export type FolderState = {
    expanded: boolean;
    /** `null` until the first successful listing. */
    children: FileEntry[] | null;
};

/** One rendered tree row: the entry plus its depth for indentation. */
export type VisibleNode = {
    node: FileEntry;
    depth: number;
};
