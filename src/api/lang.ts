import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";

export const langApi = {
    /**
     * Loads the pack for `code`: user layer (`$APPDATA/lang/<code>.json`) first,
     * then a bundled resource at the same path. Unsafe codes reject there instead
     * of escaping the layered roots; missing / malformed packs also reject.
     */
    get: (code: string) => call(() => commands.readLang(code)),
};
