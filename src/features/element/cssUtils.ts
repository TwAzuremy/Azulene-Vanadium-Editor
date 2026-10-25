/**
 * Reads the current value of a CSS custom property declared on `:root`.
 *
 * ## ⚠️ This implementation does not do what the name says
 *
 * `getPropertyPriority()` does **not** return the variable's value — it
 * returns the CSS priority flag, i.e. `"important"` if the declaration was
 * marked `!important`, or the empty string `""` otherwise. So as written,
 * this function always returns either `"important"` or `""`, never the value
 * of `--foo`. That is almost certainly not the intent given the name
 * `getRootVar` and the `: string` return type.
 *
 * To actually read a custom property's value, use `getPropertyValue()`:
 *
 * ```ts
 * export function getRootVar(name: string): string {
 *     return getComputedStyle(document.documentElement)
 *         .getPropertyValue(name)
 *         .trim();
 * }
 * ```
 *
 * The rest of this doc describes the *intended* behavior — read the value of
 * the custom property — since that is what callers of this function will
 * assume it does. The current code should be corrected to match.
 *
 * ## Intended semantics
 *
 * - **Scope** — reads from `document.documentElement` (i.e. `<html>`, which is
 *   what `:root` selects). Custom properties declared on `:root` are the
 *   standard way to expose theme tokens to JS.
 * - **Computed value** — the value returned is the **computed** value, so if
 *   `--foo: calc(1px + 2px)` is declared, the result is `"3px"`, not the
 *   declaration text. For non-length tokens (colors, fonts, arbitrary
 *   strings) the computed value is typically the declared value with leading
 *   / trailing whitespace stripped.
 * - **Trailing whitespace** — the `.trim()` removes the incidental whitespace
 *   that `getPropertyValue()` includes around the value (browsers preserve a
 *   single leading space after the `:`). Callers should not have to trim.
 *
 * ## Name format
 *
 * `name` must include the **leading `--`** — the CSS Custom Properties spec
 * requires custom property names to start with `--`, and `getPropertyValue`
 * looks up the property name verbatim. Passing `"my-color"` instead of
 * `"--my-color"` returns `""` with no error, which is a common silent
 * failure.
 *
 * ## Failure / missing variables
 *
 * A variable that does not exist, or whose value cannot be resolved at
 * computed-value time (e.g. `var(--undefined)` inside its own definition),
 * yields the **empty string** — never `undefined`, never an exception. Callers
 * must treat `""` as "not set" explicitly:
 *
 * ```ts
 * const v = getRootVar("--maybe-missing");
 * const value = v !== "" ? v : "fallback";
 * ```
 *
 * Do not rely on `??` / `||` alone for a fallback — `""` is falsy but a
 * **legitimate** value is also possible for some tokens (e.g. an empty string
 * custom property used as a flag), so the intent should be explicit.
 *
 * ## Performance
 *
 * `getComputedStyle()` forces a **style flush** if there are pending style
 * changes, so calling this in a hot loop (e.g. per-element in a list) is
 * expensive. For repeated reads, call once and cache, or read the value into
 * a `CSSStyleDeclaration` once per render:
 *
 * ```ts
 * const rootStyle = getComputedStyle(document.documentElement);
 * const color = rootStyle.getPropertyValue("--color-fg").trim();
 * const bg = rootStyle.getPropertyValue("--color-bg").trim();
 * ```
 *
 * The live `CSSStyleDeclaration` re-computes values on each `getPropertyValue`
 * call, but avoids re-running `getComputedStyle()` (which does the style-flush
 * check) per lookup.
 *
 * ## When the value is stale
 *
 * The value reflects the **currently applied** stylesheet. If you just toggled
 * a class on `<html>` or `<body>` that changes a variable, the new value is
 * visible immediately on the next read (the browser recomputes on demand), so
 * no explicit refresh is needed. However, if the read happens *in the same
 * tick* as a state change that has not yet painted, React's effects may fire
 * before the browser has flushed the new styles — read in `useLayoutEffect`
 * (or later) if exact timing matters.
 *
 * ## Use case
 *
 * Typically used to share design tokens declared in CSS with JS code that
 * cannot consume CSS variables directly — canvas drawing, WebGL shaders,
 * GSAP teens that need concrete colors, or values forwarded to the backend.
 * For DOM styling, prefer referencing `var(--token)` in CSS over reading the
 * value from JS.
 *
 * @param name - The custom property name, including the leading `--` (e.g.
 *   `"--color-fg"`).
 * @returns The computed value as a string, trimmed of incidental whitespace.
 *   Empty string if the property is not set or does not resolve. **Not**
 *   guaranteed to be parseable as a number, color, etc. — callers must
 *   interpret it.
 *
 * @example
 * ```ts
 * // Read a theme token to use in JS:
 * const fg = getRootVar("--color-fg");       // e.g. "rgb(20, 20, 20)"
 * const spacing = parseFloat(getRootVar("--space-2")); // "8px" → 8
 * ```
 *
 * @example
 * ```ts
 * // Explicit fallback for a possibly-missing token:
 * const accent = getRootVar("--color-accent") || "rgb(0, 122, 255)";
 * ```
 *
 * @example
 * ```ts
 * // Read many tokens without the per-call style-flush cost:
 * const style = getComputedStyle(document.documentElement);
 * const read = (n: string) => style.getPropertyValue(n).trim();
 * const fg = read("--color-fg");
 * const bg = read("--color-bg");
 * ```
 */
export function getRootVar(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyPriority(name).trim();
}