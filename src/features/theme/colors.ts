/**
 * Per-mode interface colour overrides.
 *
 * A colour is stored once per theme mode, so the light and dark palettes can be
 * tuned independently: switching the page theme switches which stored value is
 * painted. Values are plain CSS colour strings (`rgb()` / `rgba()`), written as
 * inline custom properties on `<html>` — the stylesheet's palette stays the
 * fallback for any colour the user has not overridden, and resetting a colour is
 * simply removing it from the configuration.
 */

import type { AppConfig } from "@/bindings.ts";
import { resolveTheme } from "@/features/theme/theme.ts";

/** Theme mode a colour override belongs to. */
export type ColorMode = "light" | "dark";

/**
 * Registry of the interface colours exposed in the settings panel.
 *
 * `light` / `dark` mirror the palette in `src/styles/index.scss`; the picker
 * shows those defaults whenever the configuration has no override for the mode,
 * which is why the panel does not need a backend round trip to render.
 */
export type SettingsColor = {
    /** Stable key in `AppConfig.colors.{light,dark}`. */
    id: string;

    /** Custom property the override writes. */
    cssVar: string;

    /** i18n key of the row heading. */
    labelKey: string;

    /** i18n key of the row description. */
    descriptionKey: string;

    /** Palette value used while the light theme is active. */
    light: string;

    /** Palette value used while the dark theme is active. */
    dark: string;
};

/**
 * Every customizable color, in panel order.
 *
 * Only the brand color is exposed for now: the stylesheet derives the subtle,
 * strong and scrollbar shades from it with `color-mix`, so overriding it is
 * enough to recolor the whole interface and a second entry would let the
 * derived shades drift out of sync with the base color.
 */
export const SETTINGS_COLORS: readonly SettingsColor[] = [
    {
        id: "brand",
        cssVar: "--color-brand",
        labelKey: "ave.settings.appearance.colors.brand",
        descriptionKey: "ave.settings.appearance.colors.brand.description",
        light: "rgb(20, 100, 200)",
        dark: "rgb(64, 145, 255)",
    },
];

/** The mode a boolean theme resolves to. */
export function colorModeOf(dark: boolean): ColorMode {
    return dark ? "dark" : "light";
}

/** Finds a registry entry; `undefined` for an id this build does not know. */
export function findSettingsColor(id: string): SettingsColor | undefined {
    return SETTINGS_COLORS.find((color) => color.id === id);
}

/**
 * The color currently shown for one mode: the stored override when it exists,
 * otherwise the palette default.
 *
 * An empty string is treated as "no override" because the config is written by
 * hand-editable JSON and an empty value would otherwise paint nothing.
 */
export function resolveColorValue(
    config: AppConfig | null | undefined,
    id: string,
    mode: ColorMode,
): string {
    const override = config?.colors?.[mode]?.[id];
    if (override !== undefined && override !== "") return override;

    return findSettingsColor(id)?.[mode] ?? "";
}

/**
 * Paints one override immediately, without waiting for the store round trip.
 *
 * Used while the picker is dragged so the preview stays at pointer speed; a
 * failed save calls {@link applyColorOverrides} to put the stored value back.
 */
export function previewColor(id: string, value: string): void {
    const color = findSettingsColor(id);
    if (color !== undefined) {
        document.documentElement.style.setProperty(color.cssVar, value);
    }
}

/**
 * Mirrors the stored overrides for the active theme onto `<html>`.
 *
 * Must run whenever the configuration or the resolved theme changes: an inline
 * custom property beats both the light and the dark rules in the stylesheet, so
 * a value painted for one mode would otherwise leak into the other.
 */
export function applyColorOverrides(config: AppConfig | null | undefined): void {
    const mode = colorModeOf(resolveTheme(config));
    const root = document.documentElement;

    for (const color of SETTINGS_COLORS) {
        const override = config?.colors?.[mode]?.[color.id];

        if (override === undefined || override === "") {
            root.style.removeProperty(color.cssVar);
        } else {
            root.style.setProperty(color.cssVar, override);
        }
    }
}
