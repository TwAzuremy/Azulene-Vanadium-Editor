/**
 * Theme application, kept outside React so startup can paint the persisted
 * theme before the first render.
 */

import type { AppConfig } from "@/bindings.ts";

/** Media query the "follow the system" theme mode listens to. */
const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

/**
 * Applies a theme to the document root.
 *
 * The `data-theme` attribute is what `src/styles/index.scss` keys its dark
 * palette off, so this is the only place that should write it.
 */
export function applyTheme(dark: boolean): void {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/**
 * Whether a View Transition swap currently owns the document theme.
 *
 * The sidebar persists the choice optimistically, so the store notifies React
 * before the swap starts. Without this guard `App`'s mirror effect would repaint
 * `<html>` right then, every colour transition in the window would begin on its
 * own schedule, and the button beside the toggle would visibly cross-fade
 * before the reveal circle even exists. While the guard is up the switcher is
 * the only writer of `data-theme`.
 */
let themeSwapInProgress = false;

/** Whether a theme swap is applying the theme itself right now. */
export function isThemeSwapInProgress(): boolean {
    return themeSwapInProgress;
}

/** Opens or closes the window in which a theme swap owns `data-theme`. */
export function setThemeSwapInProgress(inProgress: boolean): void {
    themeSwapInProgress = inProgress;
}

/** Whether the operating system currently prefers a dark colour scheme. */
export function prefersDarkScheme(): boolean {
    return typeof window.matchMedia === "function" && window.matchMedia(DARK_SCHEME_QUERY).matches;
}

/**
 * Resolves the theme a configuration asks for.
 *
 * `follow_system_theme` wins over `is_dark`: when it is on, the operating
 * system decides and `is_dark` only remembers the last explicit choice, so
 * turning the toggle back off returns to the theme the user picked. A missing
 * configuration (a failed load) renders light.
 */
export function resolveTheme(config: AppConfig | null | undefined): boolean {
    if (config?.follow_system_theme === true) return prefersDarkScheme();
    return config?.is_dark ?? false;
}

/**
 * Subscribes to operating-system theme changes.
 *
 * The listener is a no-op unless `follow_system_theme` is on, so a single
 * subscription can stay mounted for the app's lifetime. Returns an unsubscribe
 * function.
 */
export function watchSystemTheme(onChange: (dark: boolean) => void): () => void {
    if (typeof window.matchMedia !== "function") return () => {};

    const media = window.matchMedia(DARK_SCHEME_QUERY);
    const handler = (event: MediaQueryListEvent) => onChange(event.matches);

    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
}
