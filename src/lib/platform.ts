/**
 * Platform helpers for the webview.
 *
 * `@tauri-apps/plugin-os` is deliberately not a dependency yet: the only
 * question the UI asks is "are we on Windows?", and the user agent answers it
 * reliably in WebView2 (`Windows NT 10.0; Win64; x64`). Keep this file as the
 * single place to swap for the plugin if more platforms are needed.
 */

/**
 * Whether the application runs on Windows.
 *
 * Used to hide the Everything integration, which only exists on Windows.
 */
export function isWindowsPlatform(): boolean {
    return /Windows NT/iu.test(navigator.userAgent);
}
