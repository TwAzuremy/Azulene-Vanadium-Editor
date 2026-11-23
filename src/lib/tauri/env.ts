/**
 * Whether the page is running inside the Tauri webview.
 *
 * Tauri injects `__TAURI_INTERNALS__` into the window before any application
 * script runs, so the check is synchronous and safe at module scope. The same
 * bundle is also served to a plain browser during development, where the IPC
 * bridge and every `invoke` are missing — features that only exist in one of
 * the two runtimes branch on this.
 */
export function isTauriRuntime(): boolean {
    return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
