import i18n from 'i18next';
import {code} from "../types/i18n/code.type.ts";
import Backend from "@/i18n/backend.ts";
import {initReactI18next} from "react-i18next";
import {log} from "@/log/log.ts";

/**
 * Language codes the application ships and accepts.
 *
 * Declared `as const` so the tuple's element type is the literal union
 * `"zh_cn" | "en_us"` rather than `string[]`. This lets {@link setupI18n}
 * pass it to i18next with full type-safety, and gives callers a runtime list
 * they can iterate (e.g. to render a language picker) without duplicating the
 * codes elsewhere.
 *
 * @remarks
 * This list is **not** derived from the `code` type — it is the runtime
 * counterpart of that compile-time union. Adding a language requires updating
 * both this array and {@link code}, or the language will either be
 * unreachable (missing from the array) or unrepresentable (missing from the
 * union).
 */
export const SUPPORTED_LANGS = ["zh_cn", "en_us"] as const;

/**
 * Returns the language the app should start in.
 *
 * Currently hard-coded to `"en_us"`. Kept as a function (rather than a
 * constant) so that future implementations can read from `localStorage`,
 * `navigator.language`, or user settings without changing callers.
 *
 * @returns A member of {@link code}, guaranteed to also be in
 *   {@link SUPPORTED_LANGS}.
 *
 * @remarks
 * The returned value **must** be in {@link SUPPORTED_LANGS} — otherwise
 * i18next will refuse to load it and fall back to `fallbackLng`.
 */
function getInitialLang(): code {
    return "en_us";
}

/**
 * Initialises the i18next singleton and returns it.
 *
 * Registers {@link Backend} (IPC resource loader) and `react-i18next`
 * bindings, then initializes i18next with the app's configuration. Safe to
 * call once at startup; repeated calls re-run `init` on the same instance,
 * which is a no-op for an already-initialized i18next.
 *
 * @returns A promise resolving to the initialized i18next instance. Callers
 *   may `await` it to ensure i18next is ready before mounting React, or
 *   simply ignore the return and rely on `react-i18next` hooks (which handle
 *   the not-yet-loaded case themselves — see the `useSuspense` note below).
 *
 * @remarks
 * **`react.useSuspense: false`** — Suspense-based loading is disabled, so
 * `useTranslation` returns empty translations while a pack is loading rather
 * than suspending the tree. This is deliberate: Suspense adds a required
 * `<Suspense>` boundary and interacts awkwardly with async IPC errors. The
 * trade-off is that components may render untranslated text for one tick;
 * components that must not do that should gate on
 * `i18n.isInitialized` / `i18n.hasLoadedNamespace`.
 *
 * **`load: "currentOnly"`** — only the exact language code is loaded (e.g.
 * `"zh_cn"`), not its base (`"zh"`) or variants. This matches the backend's
 * one-file-per-code layout (`lang/<code>.json`) and avoids extra IPC calls
 * for languages that do not exist on disk.
 *
 * **`interpolation.escapeValue: false`** — React already escapes rendered
 * strings, so double-escaping would corrupt punctuation; this is the
 * recommended setting for React + i18next.
 *
 * @example
 * ```ts
 * // At app bootstrap, before rendering <App />:
 * await setupI18n();
 * ```
 */
export async function setupI18n() {
    await i18n
        .use(Backend)
        .use(initReactI18next)
        .init({
            lng: getInitialLang(),
            // Fall back to English if a requested language is unavailable or
            // fails to load (missing / malformed / forbidden pack).
            fallbackLng: "en_us",
            supportedLngs: [...SUPPORTED_LANGS],
            load: 'currentOnly',
            interpolation: {escapeValue: false},
            react: {useSuspense: false}
        })

    return i18n;
}

/**
 * Switches the active language to `code`, if it is not already active.
 *
 * Short-circuits when `code` is already the resolved language — checking
 * `i18n.resolvedLanguage` (rather than `i18n.language`) is deliberate:
 * `resolvedLanguage` reflects the language i18next actually settled on after
 * applying `fallbackLng` and `supportedLngs` filtering, which is what a
 * subsequent `useTranslation()` will read. Guarding on the raw `language`
 * value would miss the case where the requested language silently fell back
 * to another one.
 *
 * On a real change, delegates to `i18n.changeLanguage`, which triggers a
 * resource load through {@link Backend} if the target language has not been
 * fetched yet. When the promise resolves, the language has been changed and
 * (per `load: "currentOnly"`) the corresponding pack is available for
 * `useTranslation`.
 *
 * @param code - Target language. Must be a member of {@link SUPPORTED_LANGS}
 *   to actually take effect; i18next will reject unsupported codes at the
 *   `supportedLngs` filter and keep the current language instead.
 * @returns A promise that resolves once the language change (including the
 *   resource load) completes, or rejects if the load fails — e.g. the pack is
 *   missing or malformed on disk. Resolves immediately (no IPC, no load) when
 *   `code` is already active.
 *
 * @remarks
 * The early return means this function is **idempotent for the current
 * language**: calling `switchLang(currentLang)` is a cheap no-op and will not
 * re-fetch the pack or fire `languageChanged`. That makes it safe to call
 * from effect hooks / event handlers that may run repeatedly (e.g. re-renders
 * or focus events) without guarding at every call site — but it also means a
 * component relying on `languageChanged` will not be notified when the target
 * language is already active.
 *
 * @example
 * ```ts
 * await switchLang("zh_cn");
 * // Subsequent useTranslation() reads now resolve against the zh_cn pack.
 * ```
 *
 * @example
 * ```ts
 * // Safe to call unconditionally — no-op if already on "zh_cn":
 * await switchLang("zh_cn");
 * ```
 */
export async function switchLang(code: code) {
    if (i18n.resolvedLanguage === code) return;

    log.info("Switch language: " + code);
    await i18n.changeLanguage(code);
}