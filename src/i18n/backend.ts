import {BackendModule, ReadCallback} from "i18next";
import {langApi} from "@api/lang.ts";

/**
 * i18next backend module backed by the Tauri language-pack IPC.
 *
 * Conforms to i18next's {@link BackendModule} interface: a `type: "backend"`
 * marker (used by i18next's plugin detection), an `init` hook, and a `read`
 * method that produces a resource bundle for a given `(language, namespace)`
 * pair. Instances are stateless — there is no per-language cache held here;
 * i18next itself memoize loaded resources.
 */
const Backend: BackendModule = {
    /**
     * i18next backend lifecycle hook.
     *
     * Intentionally empty: this backend needs no configuration (no connection
     * options, no per-instance state). Kept because {@link BackendModule}
     * requires it, and so future options can be added here without changing
     * the module's shape.
     */
    type: "backend",
    init() {},

    /**
     * Loads the language pack for `language` and hands it to i18next.
     *
     * Called by i18next whenever it needs the resources for a language, it
     * has not yet loaded. The resolved pack is passed as the *first* callback
     * argument (`null` error); any rejection from {@link langApi.get} is
     * forwarded as the error argument with a `null` result, matching
     * {@link ReadCallback}'s `(err, data)` convention.
     *
     * @param language - Language / locale code i18next is resolving (e.g.
     *   `"en_us"`, `"zh_cn"`). Passed to the backend verbatim; the backend
     *   validates it before touching the filesystem.
     * @param _namespace - Unused. Language packs are flat maps with no
     *   namespace dimension, so every namespace resolves to the same file.
     *   Prefixed with `_` to signal intentional disuse.
     * @param callback - Node-style callback. On success: `callback(null,
     *   pack)`. On failure: `callback(err, null)` where `err` is whatever
     *   {@link langApi.get} rejected with.
     *
     * @remarks
     * The `then`/`catch` pair is used instead of `async`/`await` to make the
     * error path explicit and to keep the function returning `void` exactly
     * as {@link BackendModule} expects — i18next does not await the return
     * value; it only waits for `callback` to be invoked.
     */
    read(language: string, _namespace: string, callback: ReadCallback) {
        langApi.get(language)
            .then((result) => {
                // Success: pass the pack as the second argument, `null` error.
                callback(null, result)
            })
            // Failure: forward the rejection to i18next; `null` data so the
            // error is unambiguous.
            .catch((err) => callback(err, null));
    },
}

export default Backend;