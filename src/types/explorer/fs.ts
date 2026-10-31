/**
 * A filesystem entry describing basic metadata for a file or folder.
 *
 * @example
 * const entry: FileEntry = {
 *   name: 'vite.config.ts',
 *   isFolder: false,
 *   ext: 'ts',
 *   path: '/Users/me/project/vite.config.ts',
 *   size: 1024,
 * };
 */
export interface FileEntry {
    /** Full name including extension, e.g. `vite.config.ts`; no path separators */
    name: string;

    /** Whether this is a folder; {@link size} is always `0` when `true` */
    isFolder: boolean;

    /** Extension without the leading dot, e.g. `ts`; empty string for folders or extension-less files */
    ext: string;

    /** Absolute path, e.g. `/Users/me/project/vite.config.ts` */
    path: string;

    /** Size in bytes; `0` for folders */
    size: number;
}