import i18n from "i18next";
import { code } from "@type/i18n/code.type.ts";
import Backend from "@/i18n/backend.ts";
import { initReactI18next } from "react-i18next";
import { log } from "@/log/log.ts";
import { DEFAULT_LANG, isLangCode, SUPPORTED_LANGS } from "@/i18n/langs.ts";

/**
 * Resolves the stored language choice to a code i18next can load.
 *
 * The argument is untrusted: it comes from `config.json`, which the user may
 * hand-edit. An unknown code must fall back to {@link DEFAULT_LANG} rather than
 * reach i18next, where `supportedLngs` would silently filter it into
 * `fallbackLng` — the setting would look applied but the pack never load.
 *
 * A missing value means the configuration failed to load (startup keeps
 * going with defaults), not "follow the OS locale": the app ships two packs and
 * a stable default is easier to reason about than a surprise first launch.
 */
function resolveInitialLang(language: string | null | undefined): code {
    return language !== null && language !== undefined && isLangCode(language)
        ? language
        : DEFAULT_LANG;
}

/**
 * Initializes the i18next singleton and returns it, registering {@link Backend}
 * (IPC resource loader) and the `react-i18next` bindings.
 *
 * `language` is the persisted choice from the configuration; omit it before a
 * configuration exists (the first launch writes defaults first) and the app
 * starts in {@link DEFAULT_LANG}. See {@link resolveInitialLang} for how an
 * unsupported value is handled.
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
export async function setupI18n(language?: string | null) {
    await i18n
        .use(Backend)
        .use(initReactI18next)
        .init({
            lng: resolveInitialLang(language),
            fallbackLng: DEFAULT_LANG,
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
