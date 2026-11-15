const TIME_PATTERN = /^(\d*\.?\d+)(s|ms)$/;

/**
 * Parses a CSS time (`"1.5s"`, `"250ms"`) into milliseconds.
 *
 * Returns `null` when the value is not a literal time: a missing or uppercase
 * unit, a sign, or unevaluated CSS syntax such as `calc()`.
 */
export function stringToMilliseconds(timeStr: string): number | null {
    const match = timeStr.trim().match(TIME_PATTERN);

    if (!match) return null;

    const value = parseFloat(match[1]);
    const unit = match[2] as "s" | "ms";

    if (unit === "s") return value * 1000;

    return value;
}
