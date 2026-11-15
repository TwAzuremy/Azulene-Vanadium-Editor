/**
 * Theme application, kept outside React so startup can paint the persisted
 * theme before the first render.
 */

/**
 * Applies a theme to the document root.
 *
 * The `data-theme` attribute is what `src/styles/index.scss` keys its dark
 * palette off, so this is the only place that should write it.
 */
export function applyTheme(dark: boolean): void {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
}
