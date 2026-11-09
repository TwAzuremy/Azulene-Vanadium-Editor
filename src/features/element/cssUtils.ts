import { stringToMilliseconds } from "@features/convert/stringTo.ts";

/**
 * Reads a computed CSS custom property from `el`, defaulting to `:root`.
 *
 * Returns the computed value with incidental whitespace trimmed; nothing here
 * interprets it. `name` must include the leading `--` — without it the lookup
 * silently yields `""`.
 *
 * Unset or unresolvable properties also yield `""` — never `undefined`, never a
 * throw. `""` is falsy but can be a legitimate flag value, so test for it
 * explicitly instead of leaning on `??` / `||`.
 *
 * Pass `el` for a token that may be overridden in a subtree: reading `:root`
 * returns the root value rather than the one actually applied there.
 *
 * `getComputedStyle` forces a style flush when styles are pending, so it is
 * expensive in a hot loop — fetch the declaration once and reuse it.
 */
export function getCssVar(name: string, el: Element | null = null): string {
    return getComputedStyle(el ?? document.documentElement)
        .getPropertyValue(name)
        .trim();
}

/**
 * Expands `var(...)` references, with or without a fallback, by repeated
 * whole-string passes rather than recursion.
 *
 * Each pass replaces every reference it can resolve and the loop stops as soon as
 * a pass changes nothing. The 20-pass cap guards against cyclic definitions
 * (`--a: var(--b); --b: var(--a)`) and pathological chains — on hitting it the
 * partially expanded string is returned and may still contain `var(...)`.
 *
 * A reference that does not resolve and has no fallback becomes `"0"`, keeping the
 * result usable as a length at the cost of making "missing" and "explicitly zero"
 * indistinguishable downstream.
 */
function expandVars(value: string, el: Element): string {
    // Matches `var(--name)` and `var(--name, <fallback>)`; the fallback tolerates
    // one level of parentheses so `calc(1px + 2px)` is captured whole.
    const RE = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g;
    let result = value;
    for (let i = 0; i < 20; i++) {
        const next = result.replace(RE, (_, name: string, fallback?: string) =>
            (getCssVar(name, el) || fallback || "0").trim(),
        );
        if (next === result) break;
        result = next;
    }
    return result.trim();
}

/** Root font size when `getComputedStyle` cannot report one; matches the browser default. */
const ROOT_FONT_FALLBACK = 16;

/**
 * Converts a CSS length to pixels, expanding `var(...)` references first.
 *
 * Units: `px` or unitless as-is, `rem` × root font size, `em` × the element's
 * font size, `vw` / `vh` × viewport / 100, `pt` 96/72, `pc` 96/6, `in` 96,
 * `cm` 96/2.54, `mm` 96/25.4.
 *
 * `%` returns `NaN`: a percentage has no meaning without a reference dimension,
 * and guessing one would be wrong as often as right, so resolving it is the
 * caller's job. Unknown units and unparseable input return `0` — check for `NaN`
 * separately when "percentage" and "cannot parse" must be told apart.
 *
 * `em` is resolved against the element's **own** `font-size`, which is right for
 * margin/padding but wrong for a `font-size: Nem` declaration, where the
 * reference is the parent's size. The value alone cannot distinguish the two
 * usages.
 *
 * Anything that is not a plain `<number><unit>` (operators, `calc`, `min`,
 * `max`, `clamp`) is delegated to {@link measureLength}: correct, but it costs a
 * layout read, so prefer the unit conversions above for literal values.
 */
export function cssLengthToPx(value: string, el: Element): number {
    if (!value) return 0;

    const expanded = expandVars(value, el);
    if (!expanded) return 0;

    // Operators or `calc(`: let the browser compute it via the probe element.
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
            const root =
                parseFloat(getComputedStyle(document.documentElement).fontSize) ||
                ROOT_FONT_FALLBACK;
            return num * root;
        }
        case "em": {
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
            // `NaN`, not `0`, so "needs a reference dimension" stays distinguishable
            // from a legitimate zero.
            return Number.NaN;
        default:
            return 0;
    }
}

/**
 * Converts a CSS `<time>` to seconds, the unit animation libraries such as GSAP
 * take for `duration`.
 *
 * `var(...)` references are expanded against `el` first, so a token defined as a
 * reference resolves the same way it does for {@link cssLengthToPx}. Returns
 * `null` for anything that is not a literal time (`calc()`, a missing unit,
 * `"fast"`) — a silent zero would turn an animation into an instant jump, so the
 * caller picks the fallback.
 */
export function cssTimeToSeconds(
    value: string,
    el: Element = document.documentElement,
): number | null {
    const milliseconds = stringToMilliseconds(expandVars(value, el));

    return milliseconds === null ? null : milliseconds / 1000;
}

/**
 * Measures a length by rendering a hidden, absolutely-positioned probe `<div>` in
 * `<body>` and reading its rendered width.
 *
 * This exists because the browser is the only correct evaluator of `calc()`,
 * `min()` / `max()` / `clamp()` and units the conversions above do not cover;
 * re-implementing the CSS math grammar is not worth it.
 *
 * Each call is a DOM insert/remove plus a forced layout for
 * `getBoundingClientRect`, so do not call it in a hot loop — cache the result.
 * `position: absolute` keeps the probe out of the surrounding layout, but an
 * ancestor with `contain: size` or an unusual stacking context can still skew
 * the measurement.
 *
 * Requires `document.body`: `appendChild` throws if called before `<body>` is
 * parsed. Returns `0` for a value that resolves to zero, and `NaN` for values
 * the browser rejects — detected by the rejected declaration leaving
 * `style.width` unset, since the probe's own rendered width would be `0` either
 * way.
 */
function measureLength(value: string): number {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;";
    probe.style.width = value;
    // A rejected declaration never reaches the inline style, so an empty
    // `style.width` is how "invalid" (`NaN`) is told apart from a legitimate
    // zero-width result.
    if (probe.style.width === "") return Number.NaN;

    document.body.appendChild(probe);
    try {
        return probe.getBoundingClientRect().width;
    } finally {
        probe.remove();
    }
}
