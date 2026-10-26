/**
 * Reads the computed value of a CSS custom property from a given element
 * (defaulting to `:root`).
 *
 * ## Scope
 *
 * By default, reads from `document.documentElement` (i.e. `<html>`, which is
 * what `:root` selects) — the conventional place to declare theme tokens.
 * Pass `el` to read the property as resolved for a different element, which
 * matters when the property is **cascaded**: a `--token` can be overridden on
 * a subtree, and reading from `:root` would return the root value rather than
 * the one actually applied to `el`.
 *
 * ## What is returned
 *
 * The **computed** value: if `--foo: calc(1px + 2px)` is declared, the result
 * is `"3px"`, not the declaration text. For non-length tokens (colors, fonts,
 * arbitrary strings) the computed value is typically the declared value with
 * surrounding whitespace stripped.
 *
 * The `.trim()` removes the incidental leading space browsers keep after the
 * `:` in the declaration, so callers do not have to trim.
 *
 * ## Name format
 *
 * `name` must include the leading `--` — the CSS Custom Properties spec
 * requires it, and `getPropertyValue` looks up the name verbatim. Passing
 * `"my-color"` instead of `"--my-color"` silently returns `""`.
 *
 * ## Failure / missing variables
 *
 * A variable that does not exist, or whose value cannot be resolved at
 * computed-value time (e.g. `var(--undefined)` inside its own definition),
 * yields the **empty string** — never `undefined`, never an exception.
 *
 * Treat `""` as "not set" explicitly. Do not rely on `??` / `||` alone for a
 * fallback: `""` is falsy, but an empty string is also a *legitimate* value
 * for some flag-style tokens, so the intent should be explicit.
 *
 * ## Performance
 *
 * `getComputedStyle()` forces a **style flush** if there are pending style
 * changes, so calling this in a hot loop is expensive. For repeated reads,
 * obtain the `CSSStyleDeclaration` once and reuse it — see the batching
 * example in {@link cssLengthToPx}'s docs, or call
 * `getComputedStyle(el).getPropertyValue(name)` directly when batching
 * multiple tokens.
 *
 * ## Freshness
 *
 * The value reflects the **currently applied** stylesheet. After a class or
 * attribute change on `<html>`, the next read returns the new value (the
 * browser recomputes on demand) — no explicit refresh is needed. If the read
 * happens in the same tick as a React state change that has not painted yet,
 * the new styles may not be applied; read in `useLayoutEffect` (or later) if
 * exact timing matters.
 *
 * @param name - The custom property name **including** the leading `--`
 *   (e.g. `"--color-fg"`). Omitting `--` returns `""` silently.
 * @param el - Element to read the property from. Defaults to
 *   `document.documentElement` (`:root`). Pass a different element when the
 *   property is overridden in a subtree, and you need the value *as applied to
 *   that element*.
 * @returns The computed value as a string, trimmed of incidental whitespace.
 *   Empty string if the property is not set or does not resolve. **Not**
 *   guaranteed to be parseable as a number, color, etc. — the caller
 *   interprets it.
 *
 * @example
 * ```ts
 * // Read a theme token from :root:
 * const fg = getCssVar("--color-fg"); // e.g. "rgb(20, 20, 20)"
 * ```
 *
 * @example
 * ```ts
 * // Read a token as resolved for a specific subtree, where it may be
 * // overridden:
 * const accent = getCssVar("--color-accent", panelEl);
 * ```
 *
 * @example
 * ```ts
 * // Explicit fallback for a possibly-missing token:
 * const fallback = "rgb(0, 122, 255)";
 * const v = getCssVar("--color-accent");
 * const accent = v !== "" ? v : fallback;
 * ```
 */
export function getCssVar(name: string, el: Element | null = null): string {
    return getComputedStyle(el ?? document.documentElement).getPropertyValue(name).trim();
}

/**
 * Recursively expands `var(...)` references in a CSS value.
 *
 * Resolves both plain references (`var(--foo)`) and references with a
 * fallback (`var(--foo, 10px)`), including fallbacks that themselves contain
 * a single level of parentheses (e.g. `var(--foo, calc(1px + 2px))`).
 * Nested references — a variable whose value is another `var(...)` — are
 * resolved by repeated passes, not recursion.
 *
 * ## Why a loop with a cap
 *
 * Each pass replaces every `var(...)` it can resolve, so a chain like
 * `--a: var(--b); --b: 10px` needs two passes. The loop stops early when a
 * pass produces no change, which handles the common case in one or two
 * iterations.
 *
 * The **20-pass cap** guards against cyclic definitions
 * (`--a: var(--b); --b: var(--a)`) and pathological chains, which would
 * otherwise expand forever. On hitting the cap, the partially expanded string
 * is returned as-is; it may still contain `var(...)`, and callers should
 * expect that possibility rather than assume full resolution.
 *
 * ## Missing references
 *
 * A `var()` whose target does not exist and which has no fallback resolves to
 * `"0"` rather than being left untouched. That keeps the result syntactically
 * usable as a number in the common length-parsing case, but it means "missing"
 * and "explicitly zero" are indistinguishable in the output. If the
 * distinction matters, resolve with {@link getCssVar} directly instead.
 *
 * @param value - The CSS value to expand, e.g. `"var(--gap, 8px) var(--x)"`.
 * @param el - Element to resolve variables against. Must not be `null`; the
 *   caller supplies it so cascaded overrides in a subtree are honored.
 * @returns The expanded string. May still contain `var(...)` if the 20-pass
 *   cap was reached or a fallback itself contains an unresolvable reference.
 */
function expandVars(value: string, el: Element): string {
    // Matches `var(--name)` and `var(--name, <fallback>)`. The fallback group
    // tolerates one level of parentheses so `var(--x, calc(1px + 2px))` is
    // captured in one piece rather than truncated at the first `)`.
    const RE = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g;
    let result = value;
    for (let i = 0; i < 20; i++) {
        // Resolve each reference; a missing variable with no fallback becomes
        // "0" so the result stays usable as a numeric length.
        const next = result.replace(RE, (_, name: string, fallback?: string) =>
            (getCssVar(name, el) || fallback || "0").trim()
        );
        // No change means nothing left to resolve — stop early.
        if (next === result) break;
        result = next;
    }
    return result.trim();
}

/**
 * Root font size used when `getComputedStyle` cannot report one (e.g. a
 * detached element, or a stylesheet that has not loaded). Matches the
 * browser default.
 */
const ROOT_FONT_FALLBACK = 16;

/**
 * Parses a CSS length value into pixels.
 *
 * Resolves `var(...)` references first (see {@link expandVars}), then converts
 * the resulting length. Unlike a naive `parseFloat`, non-`px` units are
 * converted rather than being misinterpreted as pixels — `"2rem"` yields `32`,
 * not `2`.
 *
 * ## Supported units
 *
 * | Unit       | Conversion                                  |
 * |------------|---------------------------------------------|
 * | `px`, none | value as-is                                 |
 * | `rem`      | × root font size                            |
 * | `em`       | × element font size (see caveat below)      |
 * | `vw`       | × `window.innerWidth` / 100                 |
 * | `vh`       | × `window.innerHeight` / 100                |
 * | `pt`       | × 96 / 72                                   |
 * | `pc`       | × 96 / 6                                    |
 * | `in`       | × 96                                        |
 * | `cm`       | × 96 / 2.54                                 |
 * | `mm`       | × 96 / 25.4                                 |
 *
 * ## Return value conventions
 *
 * - **`%`** returns **`NaN`** — a percentage has no meaning without a
 *   reference dimension, and silently resolving it against the viewport or
 *   parent would be wrong as often as right. Callers that can supply a
 *   reference should handle `%` themselves.
 * - **Unknown units** return **`0`**, matching the "cannot parse" result for
 *   empty / malformed input. Check for `NaN` separately from `0` if the
 *   distinction between "percentage" and "unparseable" matters.
 * - **Unparseable input** (empty string, no numeric part, whitespace only)
 *   returns `0`.
 *
 * ## `calc()` and complex expressions
 *
 * Anything containing operators or `calc()` that is not a plain
 * `<number><unit>` is delegated to {@link measureLength}, which lets the
 * browser compute the value via a hidden probe element. This avoids
 * re-implementing the CSS math grammar and is correct for `calc()`, `min()`,
 * `max()`, `clamp()`, and arbitrary arithmetic — but it costs a layout read,
 * so it is slower than the unit table above.
 *
 * ## `em` caveat
 *
 * `em` is converted against **the element's own computed `font-size`**, which
 * is correct when the length is used for properties like `margin` or
 * `padding` (those are relative to the element's own font size). It is
 * **wrong** when parsing a `font-size` declaration itself — `font-size: 2em`
 * means "2 × the **parent's** font size". For that case, read the parent's
 * font size explicitly; this function cannot distinguish the two usages from
 * the value alone.
 *
 * @param value - The CSS length to parse, e.g. `"1.5rem"`,
 *   `"var(--gap)"`, `"calc(100% - 16px)"`. `var(...)` is expanded first.
 * @param el - Element used for `em` conversion and as the resolution context
 *   for `var(...)`. Must be attached to the document for `em` and for
 *   probe-based measurement to be accurate.
 * @returns The length in pixels, or `NaN` for `%`, or `0` for unparseable /
 *   unsupported input. Never throws.
 *
 * @example
 * ```ts
 * const gap = cssLengthToPx(getCssVar("--gap"), el); // "8px"  → 8
 * const pad = cssLengthToPx("1.5rem", el);           //       → 24 (at 16px root)
 * const w   = cssLengthToPx("calc(100% - 16px)", el); // measured via probe
 * const pct = cssLengthToPx("50%", el);              // → NaN
 * ```
 */
export function cssLengthToPx(value: string, el: Element): number {
    if (!value) return 0;

    const expanded = expandVars(value, el);
    if (!expanded) return 0;

    // Anything with operators or `calc(` that is not a plain
    // `<number><unit>` goes through a probe element: the browser resolves it
    // correctly, we just read the resulting width. This covers `calc`,
    // `min`/`max`/`clamp`, and any arithmetic the unit table does not handle.
    if (/[+\-*/]|calc\(/.test(expanded) && !/^-?\d*\.?\d+[a-z%]*$/i.test(expanded)) {
        return measureLength(expanded);
    }

    const match = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(expanded.trim());
    if (!match) return 0;

    const num = parseFloat(match[1]);
    if (Number.isNaN(num)) return 0;

    const unit = match[2].toLowerCase();

    switch (unit) {
        case "":
        case "px":
            return num;
        case "rem": {
            // `rem` is relative to the root element, so read `<html>`'s font
            // size rather than `el`'s.
            const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || ROOT_FONT_FALLBACK;
            return num * root;
        }
        case "em": {
            // `el`'s own font size. Correct for margin/padding; for
            // `font-size: Nem` the reference is the parent — see the `em`
            // caveat in the function docs.
            const fs = parseFloat(getComputedStyle(el).fontSize) || ROOT_FONT_FALLBACK;
            return num * fs;
        }
        case "vw":
            return (num * window.innerWidth) / 100;
        case "vh":
            return (num * window.innerHeight) / 100;
        case "pt":
            return (num * 96) / 72;
        case "pc":
            return (num * 96) / 6;
        case "in":
            return num * 96;
        case "cm":
            return (num * 96) / 2.54;
        case "mm":
            return (num * 96) / 25.4;
        case "%":
            // A percentage needs a reference dimension the caller must
            // supply; do not guess. `NaN` signals "cannot resolve" so it is
            // distinguishable from a legitimate `0`.
            return Number.NaN;
        default:
            // Unknown unit — treat as unparseable.
            return 0;
    }
}

/**
 * Measures a CSS length by letting the browser compute it.
 *
 * Creates a hidden, absolutely-positioned `<div>` with `width: <value>`,
 * appends it to `<body>`, reads its rendered width, and removes it. This is
 * the fallback for expressions the unit table cannot evaluate — `calc()`,
 * percentages in context, `min()`/`max()`/`clamp()`, or units not listed in
 * {@link cssLengthToPx}.
 *
 * ## Cost and constraints
 *
 * Each call triggers a **layout pass** (the browser must resolve the width to
 * return `getBoundingClientRect()`), plus a DOM mutation to insert and remove
 * the probe. Do not call this in a hot loop; cache the result.
 *
 * The probe is `position: absolute`, so it does not affect the surrounding
 * layout, and `visibility: hidden` keeps it out of sight. It is briefly in the
 * DOM, so an ancestor with `contain: size` or an unusual stacking context can
 * influence the measured value — for ordinary documents it measures what the
 * page would.
 *
 * ## Preconditions
 *
 * Requires `document.body` to exist. Calling this before `<body>` is parsed
 * throws when `appendChild` runs.
 *
 * @param value - Any CSS `width` value the browser can resolve, e.g.
 *   `"calc(100% - 16px)"` or `"2.5rem"`.
 * @returns The resolved width in pixels. May be `0` if the value resolves to
 *   zero, and may be `NaN` for values the browser rejects — callers that need
 *   to distinguish those cases should validate before relying on the result.
 */
function measureLength(value: string): number {
    const probe = document.createElement("div");
    probe.style.cssText =
        `position:absolute;visibility:hidden;pointer-events:none;width:${ value };`;
    document.body.appendChild(probe);

    const px = probe.getBoundingClientRect().width;
    probe.remove();

    return px;
}