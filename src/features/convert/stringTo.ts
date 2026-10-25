/**
 * Parses a CSS-style time string into milliseconds.
 *
 * Accepts the two units CSS defines for `<time>` values — seconds (`s`) and
 * milliseconds (`ms`) — with an optional fractional part. The result is a
 * plain number, suitable for `setTimeout`, `Element.animate()`, GSAP teens,
 * or anything else that wants milliseconds.
 *
 * ## Accepted format
 *
 * ```text
 * time   = number unit
 * number = \d*\.?\d+          // "1", "1.5", ".5"  (not "1.", not ".", not "+1")
 * unit   = "s" | "ms"          // case-sensitive
 * ```
 *
 * The whole string must match after trimming: leading/trailing whitespace is
 * tolerated (`"  1.5s  "` → `1500`), but **internal whitespace is not**
 * (`"1.5 s"` → `null`).
 *
 * | Input          | Result  |
 * |----------------|---------|
 * | `"1s"`         | `1000`  |
 * | `"1.5s"`       | `1500`  |
 * | `".5s"`        | `500`   |
 * | `"250ms"`      | `250`   |
 * | `"0s"`         | `0`     |
 * | `"1.5ms"`      | `1.5`   |
 * | `"  2s  "`     | `2000`  |
 *
 * ## Rejected inputs (return `null`)
 *
 * - **No unit** — `"1000"`, `"0"`. A unit is mandatory even for zero, matching
 *   the CSS `<time>` grammar (unlike `<length>`, where `0` is unitless).
 * - **Negative numbers** — `"-1s"`. The grammar has no sign; callers that need
 *   to express "before" must do so outside this parser.
 * - **Explicit sign** — `"+1s"`.
 * - **Other units** — `"1m"`, `"1h"`, `"1d"`, `"1min"`, `"1px"`.
 * - **Case variants** — `"1S"`, `"1MS"`. CSS is case-insensitive for units,
 *   but this regex is not; lowercase them before calling if needed.
 * - **Dangling decimal** — `"1.s"`, `"1."`.
 * - **Scientific notation** — `"1e3ms"`.
 * - **Non-numeric** — `""`, `"abc"`, `"calc(1s + 2s)"`, `"var(--dur)"`,
 *   `"auto"`, `"initial"`.
 * - **Unresolved CSS syntax** — `calc()`, `var()`, and `min()` are *not*
 *   evaluated. Resolve them to a literal time before calling (e.g. by reading
 *   a computed style value), or use this parser only on already-literal input.
 *
 * ## Conversion
 *
 * - `s`  → `value * 1000`
 * - `ms` → `value` (returned unchanged)
 *
 * The multiplication is plain float arithmetic, so a few values produce
 * noninteger results due to IEEE-754 rounding — e.g. `1.005s * 1000` yields
 * `1004.9999999999999` rather than `1005`. Round at the call site if an
 * integer millisecond count is required:
 *
 * ```ts
 * const ms = stringToMilliseconds("1.005s");
 * const safe = ms === null ? 0 : Math.round(ms);
 * ```
 *
 * There is also **no range check**: a string with very many digits parses to a
 * finite number and can overflow to `Infinity` after multiplication. In
 * practice CSS times are small, but this function does not enforce that.
 *
 * ## Precision
 *
 * Fractional milliseconds are preserved as-is (`"1.5ms"` → `1.5`). Callers
 * that pass the result to an API requiring integers should round themselves;
 * the parser does not silently truncate.
 *
 * @param timeStr - The time string to parse, e.g. `"1.5s"` or `"250ms"`.
 *   Whitespace on either end is ignored; the string is otherwise matched in
 *   full.
 * @returns The duration in milliseconds, or `null` if the string does not
 *   match the accepted format. The result is never `NaN` — a successful parse
 *   always produces a finite number (modulo overflow, see above). `0` is a
 *   valid, distinct return value and must not be treated as failure.
 *
 * @remarks
 * **Pure and cheap.** No DOM access, no globals, no allocation beyond the
 * regex match. Safe to call during render, in a loop, or in tests without
 * setup.
 *
 * **`null` vs. `0`.** `0` is a legitimate result (`"0s"`, `"0ms"`) and means
 * "no delay"; `null` means "unparseable". Do not use falsy checks to
 * distinguish them:
 *
 * ```ts
 * const ms = stringToMilliseconds(input);
 * if (ms === null) { /* invalid *\/ }
 * else { /* ms may be 0, that's fine *\/ }
 * ```
 *
 * **Decimal separator is `.` only.** `"1,5s"` returns `null`; locales that use
 * a comma must convert first.
 *
 * **Unreachable tail.** The final `return null` after the `if`/`else if` is
 * dead code: the regex only ever captures `"s"` or `"ms"`, and the local cast
 * `as "s" | "ms"` makes the union exhaustive for the type checker. It is
 * harmless, but can be collapsed to:
 *
 * ```ts
 * return unit === "s" ? value * 1000 : value;
 * ```
 *
 * Same behavior, less surface area to misread as "some other unit is
 * possible".
 *
 * @example
 * ```ts
 * // Feed a CSS custom property into a JS timeout:
 * const ms = stringToMilliseconds(getRootVar("--transition-duration"));
 * if (ms !== null) setTimeout(finish, ms);
 * ```
 *
 * @example
 * ```ts
 * // Parse with an explicit fallback:
 * const duration = stringToMilliseconds(raw) ?? 300;
 * ```
 *
 * @example
 * ```ts
 * // Distinguish "invalid" from "zero delay":
 * const ms = stringToMilliseconds("0s"); // 0
 * if (ms === null) {
 *     console.warn("invalid duration:", raw);
 * } else {
 *     runImmediately(ms); // respects a literal 0
 * }
 * ```
 *
 * @example
 * ```ts
 * // Invalid inputs all collapse to null:
 * stringToMilliseconds("1000");    // null — no unit
 * stringToMilliseconds("1.5 s");   // null — internal space
 * stringToMilliseconds("calc(1s)");// null — not evaluated
 * stringToMilliseconds("-1s");     // null — signed
 * ```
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