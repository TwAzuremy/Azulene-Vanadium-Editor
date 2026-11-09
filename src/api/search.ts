import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { SearchRequest } from "@/bindings.ts";

/**
 * Everything-backed file search API.
 *
 * The search runs in Rust (`utils/everything.rs`): the Everything SDK is a
 * native DLL that cannot run in the webview, and Everything answers from its
 * index, so one search is a single IPC round trip.
 */
export const searchApi = {
    /**
     * Returns the absolute path of the first file under `folder` whose name
     * matches `query`, or `null` when nothing matches.
     *
     * Matching defaults to Everything's fuzzy mode: every character of the
     * query must appear in the file name, in order, ignoring case. Set
     * `matchWholeWord` to require the query as a whole word, or `useRegex` to
     * treat it as a regular expression matched against file names.
     *
     * A rejection is an `IpcError` whose `kind` is `"Validation"` for a relative
     * path, a non-directory or an invalid regular expression, `"NotFound"` when
     * `folder` does not exist, and `"Internal"` when Everything is not running.
     *
     * @param folder Absolute path of the folder to search, recursively.
     * @param query Text to search for.
     * @param options Match options; every flag defaults to `false`.
     */
    find: (
        folder: string,
        query: string,
        options: Pick<SearchRequest, "matchCase" | "matchWholeWord" | "useRegex"> = {},
    ): Promise<string | null> => call(() => commands.searchFiles({ folder, query, ...options })),
};
