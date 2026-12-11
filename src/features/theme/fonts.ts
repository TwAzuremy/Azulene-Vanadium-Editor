/**
 * Interface typography.
 *
 * The whole application reads `--font-family-sans` (the stylesheet appends its
 * platform fallback after the variable), so a font choice is applied as one
 * inline custom property on `<html>` instead of threading a class through every
 * component. An empty configuration keeps the stylesheet's default stack.
 *
 * A configured value is a plain comma-separated list (`Poppins, Source Han Sans
 * CN`), not raw CSS: the quoting a custom property needs is added here, so the
 * settings field stays readable and a pasted name never breaks the declaration.
 */

import type { AppConfig } from "@/bindings.ts";

/** Custom property the interface text reads its family from. */
const FONT_FAMILY_VAR = "--font-family-sans";

/** CSS-wide family keywords that must not be quoted. */
const GENERIC_FAMILIES = new Set([
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "ui-rounded",
    "emoji",
    "math",
    "fangsong",
]);

/**
 * Normalizes a stored list for display: one trimmed, unquoted name per entry.
 *
 * Handles values written by older builds (where the quotes were part of the
 * configuration) as well as human-typed text with extra separators.
 */
export function normalizeFontFamily(value: string): string {
    return splitFontFamilies(value).join(", ");
}

/**
 * Turns a plain family list into a valid CSS value, quoting names as needed.
 *
 * Quoting every non-generic name keeps multi-word families such as `Source Han
 * Sans CN` intact, and stripping the user's own quotes first means storing and
 * re-reading a value is idempotent.
 */
export function formatFontFamily(value: string): string {
    return splitFontFamilies(value)
        .map((family) => (GENERIC_FAMILIES.has(family.toLowerCase()) ? family : `"${family}"`))
        .join(", ");
}

/** Splits a list into names, dropping quoting and empty entries. */
function splitFontFamilies(value: string): string[] {
    return value
        .split(",")
        .map((family) =>
            family
                .trim()
                .replace(/^["']+|["']+$/g, "")
                .trim(),
        )
        .filter((family) => family.length > 0);
}

/**
 * Applies the configured interface font family.
 *
 * Must run on startup and whenever the configuration changes: an inline custom
 * property beats the `:root` declaration, and removing it is how the default
 * stack is restored.
 */
export function applyFontFamily(config: AppConfig | null | undefined): void {
    const root = document.documentElement;
    const family = formatFontFamily(config?.font_family ?? "");

    if (family === "") {
        root.style.removeProperty(FONT_FAMILY_VAR);
    } else {
        root.style.setProperty(FONT_FAMILY_VAR, family);
    }
}
