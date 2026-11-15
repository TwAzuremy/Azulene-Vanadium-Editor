import { stringToMilliseconds } from "@lib/convert/time.ts";

/**
 * Reads a computed CSS custom property from `el`, defaulting to `:root`.
 *
 * `name` must include the leading `--`. Unset properties return `""`, never
 * `undefined`. Pass `el` when a token may be overridden in a subtree.
 */
export function getCssVar(name: string, el: Element | null = null): string {
    return getComputedStyle(el ?? document.documentElement)
        .getPropertyValue(name)
        .trim();
}

/**
 * Expands `var()` references, with or without fallbacks.
 *
 * Repeated passes stop when nothing changes; the cap breaks cyclic definitions.
 * An unresolved reference without a fallback becomes `"0"`.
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
 * Converts a CSS length to pixels, expanding `var()` references first.
 *
 * `%` returns `NaN`; unknown or unparseable values return `0`. Complex
 * expressions (`calc`, `min`, `max`, `clamp`) are measured by the browser, so
 * prefer the unit conversions for literal values.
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
            // `NaN` keeps "needs a reference dimension" distinct from a real zero.
            return Number.NaN;
        default:
            return 0;
    }
}

/**
 * Converts a CSS time to seconds, the unit animation libraries expect.
 *
 * Returns `null` for anything that is not a literal time, so callers choose
 * their own fallback rather than getting a silent zero.
 */
export function cssTimeToSeconds(
    value: string,
    el: Element = document.documentElement,
): number | null {
    const milliseconds = stringToMilliseconds(expandVars(value, el));

    return milliseconds === null ? null : milliseconds / 1000;
}

/**
 * Measures a length by rendering a hidden probe and reading its width.
 *
 * The browser is the only correct evaluator of `calc()` and friends, but each
 * call forces a layout, so cache the result. Returns `NaN` when the browser
 * rejects the declaration.
 */
function measureLength(value: string): number {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;";
    probe.style.width = value;
    // A rejected declaration never reaches the inline style.
    if (probe.style.width === "") return Number.NaN;

    document.body.appendChild(probe);
    try {
        return probe.getBoundingClientRect().width;
    } finally {
        probe.remove();
    }
}
