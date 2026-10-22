import {SUPPORTED_LANGS} from "@/i18n";

/**
 * The set of language codes the application supports.
 *
 * Derived from {@link SUPPORTED_LANGS} rather than declared independently, so
 * the runtime list and the compile-time union **cannot drift**. Adding a
 * language is a one-line change: append it to `SUPPORTED_LANGS`, and this type
 * — along with every `switchLang(code)` call site and `i18n` config — picks it
 * up automatically.
 *
 * Resolves to the literal union `"zh_cn" | "en_us"` today. This works because
 * `SUPPORTED_LANGS` is declared `as const`: without it, the array element type
 * would widen to `string` and `code` would degenerate to `string`, silently
 * losing all type-checking at call sites.
 *
 * @remarks
 * This module imports `SUPPORTED_LANGS` from `@/i18n/index.ts`, which in turn
 * imports `code` from here — a cycle. It is safe **only** because this is a
 * type-only import (`import type`): it is erased at compile time, so no
 * runtime dependency is created. Importing `SUPPORTED_LANGS` as a *value*
 * here would introduce a real runtime cycle; do not do that.
 *
 * @see {@link SUPPORTED_LANGS} — the runtime source of truth.
 */
export type code = (typeof SUPPORTED_LANGS[number]);