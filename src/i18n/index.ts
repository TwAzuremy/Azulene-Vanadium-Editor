import i18n from "i18next";
import { code } from "@type/i18n/code.type.ts";
import Backend from "@/i18n/backend.ts";
import { initReactI18next } from "react-i18next";
import { log } from "@/log/log.ts";
import { SUPPORTED_LANGS } from "@/i18n/langs.ts";

/**
 * The language the app starts in, currently hard-coded to `"en_us"`.
 *
 * A function rather than a constant so a future implementation can read
 * `localStorage`, `navigator.language` or user settings without changing
 * callers. The result must be in {@link SUPPORTED_LANGS}, or i18next refuses
 * the load and falls back to `fallbackLng`.
 */
function getInitialLang(): code {
    return "en_us";
}

/**
 * Initializes the i18next singleton and returns it, registering {@link Backend}
 * (IPC resource loader) and the `react-i18next` bindings.
 *
 * `react.useSuspense: false` — `useTranslation` returns empty strings while a
 * pack loads instead of suspending the tree; Suspense would require a boundary
 * and interacts awkwardly with async IPC errors. Components that must not flash
 * untranslated text should gate on `i18n.isInitialized` / `hasLoadedNamespace`.
 *
 * `load: "currentOnly"` loads only the exact code (e.g. `"zh_cn"`), never its
 * base (`"zh"`), matching the backend's one-file-per-code layout and avoiding
 * IPC calls for languages absent from disk. `escapeValue: false` because React
 * already escapes rendered strings.
 */
export async function setupI18n() {
    await i18n
        .use(Backend)
        .use(initReactI18next)
        .init({
            lng: getInitialLang(),
            fallbackLng: "en_us",
            supportedLngs: [...SUPPORTED_LANGS],
            load: "currentOnly",
            interpolation: { escapeValue: false },
            react: { useSuspense: false },
        });

    return i18n;
}

/**
 * Switches the active language to `code`, if it is not already active.
 *
 * The guard reads `i18n.resolvedLanguage`, not `i18n.language`: the former is
 * the language i18next settled on after `fallbackLng` / `supportedLngs`
 * filtering, i.e. what a subsequent `useTranslation()` reads. The raw value
 * would miss a silent fallback.
 *
 * A real change delegates to `i18n.changeLanguage`, which loads the pack
 * through {@link Backend}. The early return makes this idempotent for the
 * current language — safe to call from repeatedly-run effects and handlers —
 * but `languageChanged` will not fire in that case.
 */
export async function switchLang(code: code) {
    if (i18n.resolvedLanguage === code) {
        log.debug("Language switch skipped, already using:", code);
        return;
    }

    log.info("Switch language: " + code);
    await i18n.changeLanguage(code);
    log.debug("Language switched to:", code, "| resolved:", i18n.resolvedLanguage);
}
