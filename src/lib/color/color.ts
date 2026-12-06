/**
 * Colour model of {@link AveColorPicker}.
 *
 * HSV keeps the two sliders honest: the saturation/value square maps linearly to
 * `s` and `v`, and the hue bar to `h`, so a position on screen can be converted
 * back into the model without drift. Alpha is a plain 0–1 ratio.
 */
export type HsvColor = {
    /** Hue in degrees, 0–360 (360 wraps to 0). */
    h: number;
    /** Saturation, 0–1. */
    s: number;
    /** Value (brightness), 0–1. */
    v: number;
    /** Opacity, 0–1. */
    a: number;
};

/**
 * The colour shown before anything is chosen; also the stylesheet's fallback.
 *
 * Opaque white, matching the picker's `rgb(255, 255, 255)` default: a saturated
 * red would make an untouched picker look like a deliberate choice.
 */
export const DEFAULT_COLOR: HsvColor = { h: 0, s: 0, v: 1, a: 1 };

const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_PATTERN = /^(rgba?|hsla?)\(\s*([^)]*)\s*\)$/i;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function byteToHex(value: number): string {
    return Math.round(clamp(value, 0, 255))
        .toString(16)
        .padStart(2, "0");
}

/**
 * Splits the inside of a colour function.
 *
 * Commas and whitespace are interchangeable — `rgb(255, 0, 0)` and
 * `rgb(255 0 0)` both work — and a `/` before the alpha is punctuation, not a
 * value, so it becomes a separator too.
 */
function splitTokens(body: string): string[] {
    return body
        .replace(/\//g, " ")
        .split(/[\s,]+/)
        .filter((token) => token.length > 0);
}

/**
 * Reads one RGB channel, either `0–255` or a percentage of 255.
 * Returns `null` for anything that is not a number.
 */
function parseChannel(token: string): number | null {
    const text = token.trim();
    const value = Number.parseFloat(text);

    if (!Number.isFinite(value)) return null;

    return text.endsWith("%") ? clamp(value / 100, 0, 1) * 255 : clamp(value, 0, 255);
}

/**
 * Reads an opacity token: `0–1`, a percentage, or `0–255`.
 *
 * Values above 1 are read as bytes — `rgba(0, 0, 0, 128)` is common outside CSS
 * and cannot mean opacity 128, so the two ranges never collide.
 */
function parseAlpha(token: string | undefined): number {
    if (token === undefined) return 1;

    const text = token.trim();
    const value = Number.parseFloat(text);

    if (!Number.isFinite(value)) return Number.NaN;
    if (text.endsWith("%")) return clamp(value / 100, 0, 1);

    return value > 1 ? clamp(value / 255, 0, 1) : clamp(value, 0, 1);
}

/**
 * Reads a percentage-style amount used by `hsl()`, tolerating a bare fraction:
 * `100%`, `100` and `1` all mean "full".
 */
function parsePercent(token: string): number | null {
    const text = token.trim();
    const value = Number.parseFloat(text.replace(/%$/, ""));

    if (!Number.isFinite(value)) return null;

    return clamp(text.endsWith("%") || value > 1 ? value / 100 : value, 0, 1);
}

/** Reads the hue of `hsl()`, accepting an optional `deg` suffix. */
function parseHueValue(token: string): number | null {
    const value = Number.parseFloat(token.trim().replace(/deg$/i, ""));

    if (!Number.isFinite(value)) return null;

    return ((value % 360) + 360) % 360;
}

/** Converts RGB (0–255 per channel) to HSV; alpha is passed straight through. */
export function rgbToHsv(r: number, g: number, b: number, a: number): HsvColor {
    const red = clamp(r, 0, 255) / 255;
    const green = clamp(g, 0, 255) / 255;
    const blue = clamp(b, 0, 255) / 255;

    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;

    let h = 0;
    if (delta !== 0) {
        if (max === red) h = 60 * (((green - blue) / delta) % 6);
        else if (max === green) h = 60 * ((blue - red) / delta + 2);
        else h = 60 * ((red - green) / delta + 4);
    }

    return {
        h: (h + 360) % 360,
        s: max === 0 ? 0 : delta / max,
        v: max,
        a: clamp(a, 0, 1),
    };
}

/** Converts HSV back to RGB (0–255 per channel). */
export function hsvToRgb(color: HsvColor): { r: number; g: number; b: number } {
    const hue = ((color.h % 360) + 360) % 360;
    const saturation = clamp(color.s, 0, 1);
    const value = clamp(color.v, 0, 1);

    const chroma = value * saturation;
    const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
    const offset = value - chroma;

    let rgb: [number, number, number];
    if (hue < 60) rgb = [chroma, secondary, 0];
    else if (hue < 120) rgb = [secondary, chroma, 0];
    else if (hue < 180) rgb = [0, chroma, secondary];
    else if (hue < 240) rgb = [0, secondary, chroma];
    else if (hue < 300) rgb = [secondary, 0, chroma];
    else rgb = [chroma, 0, secondary];

    return {
        r: Math.round((rgb[0] + offset) * 255),
        g: Math.round((rgb[1] + offset) * 255),
        b: Math.round((rgb[2] + offset) * 255),
    };
}

/** Converts HSL (hue in degrees, saturation/lightness 0–1) to RGB 0–255. */
function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
    const offset = lightness - chroma / 2;

    let rgb: [number, number, number];
    if (hue < 60) rgb = [chroma, secondary, 0];
    else if (hue < 120) rgb = [secondary, chroma, 0];
    else if (hue < 180) rgb = [0, chroma, secondary];
    else if (hue < 240) rgb = [0, secondary, chroma];
    else if (hue < 300) rgb = [secondary, 0, chroma];
    else rgb = [chroma, 0, secondary];

    return [
        Math.round((rgb[0] + offset) * 255),
        Math.round((rgb[1] + offset) * 255),
        Math.round((rgb[2] + offset) * 255),
    ];
}

/** Parses `#rrggbb` and the 3/4/6/8-digit forms, with or without the `#`. */
function parseHex(input: string): HsvColor | null {
    const match = HEX_PATTERN.exec(input);
    if (match === null) return null;

    const digits = match[1];

    if (digits.length === 3 || digits.length === 4) {
        const [r, g, b, a] = digits.split("").map((digit) => Number.parseInt(digit + digit, 16));
        return rgbToHsv(r, g, b, a === undefined ? 1 : a / 255);
    }

    const r = Number.parseInt(digits.slice(0, 2), 16);
    const g = Number.parseInt(digits.slice(2, 4), 16);
    const b = Number.parseInt(digits.slice(4, 6), 16);
    const a = digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1;

    return rgbToHsv(r, g, b, a);
}

/** Parses `rgb()` / `rgba()` with either separator style. */
function parseRgbFunction(body: string): HsvColor | null {
    const tokens = splitTokens(body);
    if (tokens.length !== 3 && tokens.length !== 4) return null;

    const [r, g, b] = tokens.slice(0, 3).map(parseChannel);
    if (r === null || g === null || b === null) return null;

    const a = parseAlpha(tokens[3]);
    if (!Number.isFinite(a)) return null;

    return rgbToHsv(r, g, b, a);
}

/** Parses `hsl()` / `hsla()` with either separator style. */
function parseHslFunction(body: string): HsvColor | null {
    const tokens = splitTokens(body);
    if (tokens.length !== 3 && tokens.length !== 4) return null;

    const hue = parseHueValue(tokens[0]);
    const saturation = parsePercent(tokens[1]);
    const lightness = parsePercent(tokens[2]);
    if (hue === null || saturation === null || lightness === null) return null;

    const a = parseAlpha(tokens[3]);
    if (!Number.isFinite(a)) return null;

    const [r, g, b] = hslToRgb(hue, saturation, lightness);

    return rgbToHsv(r, g, b, a);
}

/**
 * Parses the text a user may type into the colour field.
 *
 * Accepted: hex with or without `#` in 3, 4, 6 and 8 digits; `rgb()`/`rgba()`
 * and `hsl()`/`hsla()` with commas or spaces (and an optional `/` before the
 * alpha). Anything else returns `null`, which the picker treats as "not a
 * colour" and ignores.
 *
 * @param allowAlpha When `false`, the alpha of the input is dropped rather than
 *   kept for later: a picker without an alpha bar must not silently carry one.
 */
export function parseColor(input: string, allowAlpha: boolean): HsvColor | null {
    const text = input.trim();
    if (text.length === 0) return null;

    const hex = parseHex(text);
    if (hex !== null) return allowAlpha ? hex : { ...hex, a: 1 };

    const functional = FUNCTION_PATTERN.exec(text);
    if (functional === null) return null;

    const name = functional[1].toLowerCase();
    const body = functional[2];

    const parsed = name.startsWith("rgb") ? parseRgbFunction(body) : parseHslFunction(body);
    if (parsed === null) return null;

    return allowAlpha ? parsed : { ...parsed, a: 1 };
}

/**
 * Formats a colour as hex — `#rrggbb`, or `#rrggbbaa` once it is translucent.
 *
 * Without an alpha bar the result always stays 6 digits, so the text can never
 * reintroduce an opacity the picker does not show.
 */
export function toHex(color: HsvColor, allowAlpha: boolean): string {
    const { r, g, b } = hsvToRgb(color);
    const alpha = allowAlpha ? clamp(color.a, 0, 1) : 1;

    const base = `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;

    return alpha < 1 ? `${base}${byteToHex(alpha * 255)}` : base;
}

/** CSS value painted into the swatch and slider previews. */
export function toCssColor(color: HsvColor, allowAlpha: boolean): string {
    const { r, g, b } = hsvToRgb(color);
    const alpha = allowAlpha ? clamp(color.a, 0, 1) : 1;

    if (alpha >= 1) return `rgb(${r} ${g} ${b})`;

    return `rgb(${r} ${g} ${b} / ${Number(alpha.toFixed(3))})`;
}

/**
 * Formats a colour as a CSS `rgb()` / `rgba()` string with comma separators.
 *
 * This is the text the picker shows and reports, and it round-trips through
 * {@link parseColor} unchanged. Keeping the alpha as a decimal avoids the
 * 1/255 quantisation of `#rrggbbaa`: a value typed or dragged as `0.5` would
 * otherwise come back as `0.502` on the next hex conversion.
 */
export function toRgbColor(color: HsvColor, allowAlpha: boolean): string {
    const { r, g, b } = hsvToRgb(color);
    const alpha = allowAlpha ? clamp(color.a, 0, 1) : 1;

    if (alpha >= 1) return `rgb(${r}, ${g}, ${b})`;

    return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`;
}

/** Position of the saturation/value handle, as fractions of the panel. */
export function panelPosition(color: HsvColor): { x: number; y: number } {
    return { x: clamp(color.s, 0, 1), y: 1 - clamp(color.v, 0, 1) };
}

/** Position of the hue handle, as a fraction of the bar. */
export function huePosition(color: HsvColor): number {
    return (((color.h % 360) + 360) % 360) / 360;
}

/** Position of the alpha handle, as a fraction of the bar. */
export function alphaPosition(color: HsvColor): number {
    return clamp(color.a, 0, 1);
}
