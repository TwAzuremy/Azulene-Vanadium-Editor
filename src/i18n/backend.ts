import { BackendModule, ReadCallback } from "i18next";
import { langApi } from "@api/lang.ts";
import { log } from "@/log/log.ts";

/**
 * i18next backend module backed by the Tauri language-pack IPC.
 *
 * Implements {@link BackendModule}: a `type: "backend"` marker, an `init` hook,
 * and `read`, which produces a bundle for a `(language, namespace)` pair.
 * Stateless — i18next memoizes loaded resources itself.
 */
const Backend: BackendModule = {
    type: "backend",
    init() {},

    /**
     * Loads the language pack for `language` and hands it to i18next through
     * `callback`, following the `(err, data)` convention: a rejection from
     * {@link langApi.get} becomes the error argument.
     *
     * `then`/`catch` instead of `async`/`await` keeps the function returning
     * `void` as {@link BackendModule} expects — i18next ignores the return value
     * and waits only for `callback`.
     *
     * `_namespace` is unused: packs are flat maps with no namespace dimension.
     */
    read(language: string, _namespace: string, callback: ReadCallback) {
        log.debug("Loading the language pack:", language);

        langApi
            .get(language)
            .then((result) => {
                log.debug("Language pack loaded:", language, "| keys:", Object.keys(result).length);
                callback(null, result);
            })
            .catch((err) => {
                log.error("Failed to load the language pack:", language, err);
                callback(err, null);
            });
    },
};

export default Backend;
