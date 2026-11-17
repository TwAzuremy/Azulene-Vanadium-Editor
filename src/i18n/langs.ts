/**
 * Language codes the application ships and accepts: `"zh_cn" | "en_us"`.
 *
 * `as const` keeps the element type a literal union instead of `string`. This is
 * the runtime counterpart of the compile-time `code` union — adding a language
 * means updating both, or it ends up unreachable (missing here) or
 * unrepresentable (missing from the union).
 */
export const SUPPORTED_LANGS = ["zh_cn", "en_us"] as const;

/**
 * The language the app starts in when nothing valid is persisted yet.
 *
 * Named rather than taken as `SUPPORTED_LANGS[0]`, so reordering the list for
 * the settings dropdown cannot silently change the startup language.
 */
export const DEFAULT_LANG: (typeof SUPPORTED_LANGS)[number] = "en_us";

/**
 * Narrows an untrusted string — `config.json` is user-editable — to a shipped
 * language code.
 *
 * The lookup widens the tuple to `readonly string[]` so the predicate accepts
 * any string, while the return type stays the literal union: a positive result
 * is usable as a `code` without a further cast.
 */
export function isLangCode(value: string): value is (typeof SUPPORTED_LANGS)[number] {
    return (SUPPORTED_LANGS as readonly string[]).includes(value);
}
