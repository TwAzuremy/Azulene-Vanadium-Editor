/**
 * Language codes the application ships and accepts: `"zh_cn" | "en_us"`.
 *
 * `as const` keeps the element type a literal union instead of `string`. This is
 * the runtime counterpart of the compile-time `code` union — adding a language
 * means updating both, or it ends up unreachable (missing here) or
 * unrepresentable (missing from the union).
 */
export const SUPPORTED_LANGS = ["zh_cn", "en_us"] as const;
