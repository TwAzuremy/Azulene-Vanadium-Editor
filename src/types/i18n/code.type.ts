import { SUPPORTED_LANGS } from "@/i18n/langs.ts";

/**
 * The set of language codes the application supports: `"zh_cn" | "en_us"`.
 *
 * Derived from {@link SUPPORTED_LANGS} so the runtime list and the compile-time
 * union cannot drift. Requires the array's `as const`: without it the element
 * type widens to `string`, `code` degenerates to `string`, and every call-site
 * check is lost silently.
 */
export type code = (typeof SUPPORTED_LANGS)[number];
