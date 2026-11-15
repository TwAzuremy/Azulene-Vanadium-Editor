import { call } from "@/ipc/client.ts";
import { IpcError } from "@/ipc/error";
import { log } from "@/log/log.ts";
import { commands } from "@/bindings.ts";
import type { SearchMatch, SearchRequest } from "@/bindings.ts";

/**
 * File search API. Everything runs in Rust: either through the Everything SDK
 * (the default) or the native walk that needs no external client.
 */
export const searchApi = {
    /**
     * Returns up to 512 matching files under `request.folder`.
     *
     * Fuzzy matching requires the query characters in order, ignoring case;
     * `matchWholeWord` and `matchCase` refine that, while `useRegex` replaces it
     * with a pattern used exactly as written. Folders are never returned.
     *
     * Without an explicit backend, an `"Internal"` failure of Everything is
     * retried natively; any other error propagates, so malformed requests fail
     * fast.
     */
    async find(request: SearchRequest): Promise<SearchMatch[]> {
        if (request.backend !== void 0) {
            return call(() => commands.searchFiles(request));
        }

        try {
            // Silent: the fallback below reports a single failure for both attempts.
            return await call(() => commands.searchFiles(request), { silent: true });
        } catch (error) {
            if (!(error instanceof IpcError) || !error.is("Internal")) throw error;

            log.warn("Everything is unavailable, falling back to the native search:", error);
        }

        return call(() => commands.searchFiles({ ...request, backend: "native" }));
    },
};
