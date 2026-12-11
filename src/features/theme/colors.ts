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
import { parseColor } from "@/lib/color/color.ts";
import { useConfigStore } from "@/stores/config.ts";
import { resolveTheme } from "@/features/theme/theme.ts";

/** Theme mode a colour override belongs to. */
export type ColorMode = "light" | "dark";

/** Settings panel a colour row is listed under. */
export type SettingsColorGroup = "colors" | "font" | "background";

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

    /** Panel that lists the row. */
    group: SettingsColorGroup;

    /** i18n key of the row heading. */
    labelKey: string;

    /** i18n key of the row description. */
    descriptionKey: string;

    /** Palette value used while the light theme is active. */
    light: string;

    /** Palette value used while the dark theme is active. */
    dark: string;

    /** Whether the picker accepts an alpha channel. */
    allowAlpha: boolean;

    /** Whether the row renders a preview below the control. */
    preview: boolean;
};

/**
 * Every customizable color, in panel order.
 *
 * Only seeds are exposed: the stylesheet derives the subtle, strong and
 * scrollbar shades from them with `color-mix`, so overriding a seed is enough to
 * recolor its whole family and a second entry would let the derived shades drift
 * out of sync with the base color.
 */
export const SETTINGS_COLORS: readonly SettingsColor[] = [
    {
        id: "brand",
        cssVar: "--color-brand",
        group: "colors",
        labelKey: "ave.settings.appearance.colors.brand",
        descriptionKey: "ave.settings.appearance.colors.brand.description",
        light: "rgb(20, 100, 200)",
        dark: "rgb(64, 145, 255)",
        allowAlpha: false,
        preview: true,
    },
    {
        id: "text",
        cssVar: "--color-text-primary",
        group: "font",
        labelKey: "ave.settings.appearance.font.color",
        descriptionKey: "ave.settings.appearance.font.color.description",
        // `--palette-neutral-900` / `-100`; the derived secondary, placeholder
        // and disabled shades follow from `color-mix`, so this seed is enough.
        light: "rgb(44, 44, 46)",
        dark: "rgb(245, 245, 245)",
        allowAlpha: false,
        preview: false,
    },
    {
        id: "canvas",
        cssVar: "--color-canvas",
        group: "background",
        labelKey: "ave.settings.appearance.background.canvas",
        descriptionKey: "ave.settings.appearance.background.canvas.description",
        // `--palette-neutral-50` / `-990`.
        light: "rgb(248, 249, 250)",
        dark: "rgb(18, 18, 18)",
        allowAlpha: false,
        preview: false,
    },
    {
        id: "surface",
        cssVar: "--color-surface",
        group: "background",
        labelKey: "ave.settings.appearance.background.surface",
        descriptionKey: "ave.settings.appearance.background.surface.description",
        // `--palette-neutral-0` / `-975`.
        light: "rgb(255, 255, 255)",
        dark: "rgb(30, 30, 30)",
        allowAlpha: true,
        preview: false,
    },
];

/** The custom property the layout panels read their blur radius from. */
const LAYOUT_BLUR_VAR = "--layout-background-blur";

/** `<html data-layout-glass>` value that enables the backdrop filter. */
const LAYOUT_GLASS_ATTRIBUTE = "layoutGlass";

/** Colour whose translucency decides whether the layout blur is applied. */
const SURFACE_COLOR_ID = "surface";

/** Blur radius used when the configuration has none. Mirrors the Rust default. */
export const DEFAULT_BACKGROUND_BLUR = 8;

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

/** Alpha of a CSS colour string; opaque when the value cannot be parsed. */
function readAlpha(value: string): number {
    return parseColor(value, true)?.a ?? 1;
}

/**
 * Publishes the blur radius and decides whether the layout panels may use it.
 *
 * The panels only paint `--color-surface`, so a blur is invisible while that
 * colour is opaque and loses no GPU time: `<html data-layout-glass="on">` is what
 * arms `backdrop-filter` in the stylesheet, and it is set only for a translucent
 * surface with a positive radius.
 */
function applyLayoutGlass(blur: number, surface: string): void {
    const root = document.documentElement;
    const radius = Math.max(0, Math.round(blur));

    root.style.setProperty(LAYOUT_BLUR_VAR, `${radius}px`);

    if (radius > 0 && readAlpha(surface) < 1) {
        root.dataset[LAYOUT_GLASS_ATTRIBUTE] = "on";
    } else {
        delete root.dataset[LAYOUT_GLASS_ATTRIBUTE];
    }
}

/**
 * Paints one override immediately, without waiting for the store round trip.
 *
 * Used while the picker is dragged so the preview stays at pointer speed; a
 * failed save calls {@link applyColorOverrides} to put the stored value back.
 */
export function previewColor(id: string, value: string): void {
    const color = findSettingsColor(id);
    if (color === undefined) return;

    document.documentElement.style.setProperty(color.cssVar, value);

    // The layout blur is gated on the surface's alpha, so a drag that crosses
    // the opaque/translucent boundary has to re-arm it before the save lands.
    if (id === SURFACE_COLOR_ID) {
        const blur = useConfigStore.getState().config?.background_blur ?? DEFAULT_BACKGROUND_BLUR;
        applyLayoutGlass(blur, value);
    }
}

/**
 * Mirrors the stored overrides for the active theme onto `<html>`.
 *
 * Must run whenever the configuration or the resolved theme changes: an inline
 * custom property beats both the light and the dark rules in the stylesheet, so
 * a value painted for one mode would otherwise leak into the other. The layout
 * blur follows the same call because it depends on that mode's surface colour.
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

    applyLayoutGlass(
        config?.background_blur ?? DEFAULT_BACKGROUND_BLUR,
        resolveColorValue(config, SURFACE_COLOR_ID, mode),
    );
}
