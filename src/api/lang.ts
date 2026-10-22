import {call} from "@/ipc/client.ts";
import {commands} from "@/bindings.ts";

export const langApi = {
    /**
     * Loads the language pack identified by `code`.
     *
     * Resolution order on the backend: the user layer
     * (`$APPDATA/lang/<code>.json`) first, falling back to a bundled
     * resource of the same relative path. The returned map is a plain
     * object — mutating it locally does **not** affect the backend.
     *
     * @param code - Language / locale identifier (e.g. `"en_us"`, `"zh_cn"`).
     *   Passed to the backend verbatim and validated there; unsafe values
     *   cause the promise to reject rather than escaping the layered roots.
     * @returns A promise resolving to the parsed language pack, or rejecting
     *   if the pack is missing, unreadable, malformed, or the code produces
     *   an unsafe path.
     *
     * @example
     * ```ts
     * const pack = await langApi.get("en");
     * console.log(pack["greeting"]);
     * ```
     *
     * @example
     * ```ts
     * // Rejections cover all backend failure modes — handle one type:
     * try {
     *   const pack = await langApi.get(code);
     * } catch (err) {
     *   // err.kind: "notFound" | "forbidden" | "io" | "parse" | ...
     * }
     * ```
     */
    get: (code: string) => call(() => commands.readLang(code))
}