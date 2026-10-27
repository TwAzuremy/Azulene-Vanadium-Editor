/**
 * Parses a CSS `<time>` string (`"1.5s"`, `"250ms"`) into milliseconds.
 *
 * The pattern is anchored after trimming, so `"  2s  "` works but internal
 * whitespace (`"1.5 s"`) does not. Everything else returns `null`: a missing
 * unit (`"1000"` — mandatory even for zero, unlike `<length>`), a sign (`"-1s"`,
 * `"+1s"`), another unit (`"1m"`, `"1px"`), uppercase (`"1MS"` — CSS units are
 * case-insensitive, this regex is not), a dangling decimal (`"1."`), scientific
 * notation, and unevaluated CSS syntax (`calc()`, `var()`, `min()`), which has to
 * be resolved to a literal time first.
 *
 * Conversion is plain float arithmetic, so `"1.005s"` yields `1004.9999999999999`
 * rather than `1005`, and there is no range check: round at the call site when an
 * integer millisecond count is required.
 *
 * `0` is a valid result ("no delay") and `null` means "unparseable" — compare
 * with `=== null`, never a falsy check.
 */
export function stringToMilliseconds(timeStr: string): number | null {
    const pattern = /^(\d*\.?\d+)(s|ms)$/;
    const match = timeStr.trim().match(pattern);

    if (!match) return null;

    const value = parseFloat(match[1]);
    const unit = match[2] as "s" | "ms";

    if (unit === "s") {
        return value * 1000;
    } else if (unit === "ms") {
        return value;
    }

    return null;
}
