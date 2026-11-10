import { call } from "@/ipc/client.ts";
import { IpcError } from "@/ipc/error";
import { log } from "@/log/log.ts";
import { commands } from "@/bindings.ts";
import type { SearchMatch, SearchRequest } from "@/bindings.ts";

/**
 * File search API.
 *
 * The search runs in Rust: the Everything SDK is a native DLL that cannot run in
 * the webview, and Everything answers from its index, so one search is a single
 * IPC round trip. `request.backend` picks the service: `"everything"` (the
 * default) or `"native"`, the fallback that walks the folder itself and needs no
 * Everything client.
 */
export const searchApi = {
    /**
     * Returns the files under `request.folder` whose names match
     * `request.query`. The backend caps the list at 512 matches; an empty array
     * means nothing matched.
     *
     * Matching defaults to fuzzy mode: every character of the query must appear
     * in the file name, in order, ignoring case. Set `matchWholeWord` to require
     * the query as a whole word instead; either way `matchCase` decides whether
     * casing matters.
     *
     * `useRegex` replaces all of that: the query is a regular expression matched
     * against file names, used exactly as written — `matchCase` and
     * `matchWholeWord` do not apply to it, so the pattern controls its own
     * casing (`(?i)`) and word boundaries (`\b`). Folders are never returned.
     *
     * An explicit `request.backend` is honored as-is. With none set, the search
     * asks Everything first and, when the client is missing, closed or its SDK
     * failed, repeats the query with the native walk — such failures surface as
     * `"Internal"` errors and are the only case that falls back, so a malformed
     * request still fails fast.
     *
     * A rejection is an `IpcError` whose `kind` is `"Validation"` for a relative
     * path, a non-directory or an invalid regular expression, `"NotFound"` when
     * `folder` does not exist, and `"Internal"` when the Everything backend was
     * chosen explicitly and Everything is not running.
     *
     * @param request Folder to search recursively, the query, the match flags
     * and optionally the backend — the same shape as the `search_files`
     * command.
     */
    async find(request: SearchRequest): Promise<SearchMatch[]> {
        if (request.backend !== undefined) {
            return call(() => commands.searchFiles(request));
        }

        try {
            // Silent: the fallback below handles this failure, so the first
            // attempt should not be logged as an error of its own.
            return await call(() => commands.searchFiles(request), { silent: true });
        } catch (error) {
            if (!(error instanceof IpcError) || !error.is("Internal")) throw error;

            log.warn("Everything is unavailable, falling back to the native search:", error);
        }

        return call(() => commands.searchFiles({ ...request, backend: "native" }));
    },
};
