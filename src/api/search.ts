import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { SearchMatch, SearchRequest } from "@/bindings.ts";

/**
 * Everything-backed file search API.
 *
 * The search runs in Rust (`utils/everything.rs`): the Everything SDK is a
 * native DLL that cannot run in the webview, and Everything answers from its
 * index, so one search is a single IPC round trip.
 */
export const searchApi = {
    /**
     * Returns the files under `request.folder` whose names match
     * `request.query`, in Everything's name order. The backend caps the list at
     * 512 matches; an empty array means nothing matched.
     *
     * Matching defaults to Everything's fuzzy mode: every character of the
     * query must appear in the file name, in order, ignoring case. Set
     * `matchWholeWord` to require the query as a whole word, or `useRegex` to
     * treat it as a regular expression matched against file names. Folders are
     * never returned.
     *
     * A rejection is an `IpcError` whose `kind` is `"Validation"` for a relative
     * path, a non-directory or an invalid regular expression, `"NotFound"` when
     * `folder` does not exist, and `"Internal"` when Everything is not running.
     *
     * @param request Folder to search recursively, the query and the match
     * flags — the same shape as the `search_files` command.
     */
    find: (request: SearchRequest): Promise<SearchMatch[]> =>
        call(() => commands.searchFiles(request)),
};
