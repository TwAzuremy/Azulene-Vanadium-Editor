import "./ave-app.scss";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import i18n from "i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import AveTopbar from "@layout/topbar/AveTopbar.tsx";
import AveSidebar from "@layout/sidebar/AveSidebar.tsx";
import AveContent from "@layout/content/AveContent.tsx";
import AveFooter from "@layout/footer/AveFooter.tsx";
import AveDialog from "@ui/dialog/AveDialog.tsx";
import AveContextMenu from "@ui/context-menu/AveContextMenu.tsx";
import AveNotification from "@ui/notification/AveNotification.tsx";
import { notification } from "@/stores/notification.ts";
import { useConfigStore } from "@/stores/config.ts";
import { installShortcuts } from "@features/shortcuts/shortcuts.ts";
import {
    applyTheme,
    isThemeSwapInProgress,
    resolveTheme,
    watchSystemTheme,
} from "@/features/theme/theme.ts";
import { applyColorOverrides } from "@/features/theme/colors.ts";
import { applyFontFamily } from "@/features/theme/fonts.ts";
import { backgroundImageStyle, useBackgroundImageUrl } from "@/features/theme/background.ts";
import { flushAll, hasDirtyDocuments } from "@features/editor/session.ts";
import {
    finalizeWorkspaceSessions,
    installWorkspaceSessionRecorder,
} from "@features/workspace/workspaceSession.ts";
import { confirmDialog } from "@ui/confirm-dialog/confirmDialog.tsx";
import { log } from "@/log/log.ts";

function App() {
    const { t } = useTranslation();
    const configError = useConfigStore((state) => state.error);

    /**
     * The error the user has already been told about. `load()` can fail before
     * the first render, so the effect reports a failure that predates it too;
     * the ref keeps a StrictMode remount (and any re-render) from stacking a
     * second copy of the same card.
     */
    const notifiedError = useRef<unknown>(null);

    // A missing configuration means defaults everywhere (theme, window state),
    // which is worth a longer countdown than a failed action.
    useEffect(() => {
        if (configError === null || notifiedError.current === configError) return;

        notifiedError.current = configError;
        notification.error(t("ave.notification.settings.load-failed"), 8);
    }, [configError, t]);

    useEffect(() => installShortcuts(), []);

    // Tabs and carets of the open workspace follow the user between visits;
    // the recorder debounces, so typing never writes to localStorage directly.
    useEffect(() => installWorkspaceSessionRecorder(), []);

    /**
     * Mirrors the configuration's theme onto `<html>`. Runs after the settings
     * panel or the sidebar toggle writes, so the document follows without a
     * reload; the startup path in `main.tsx` covers the first paint.
     */
    const config = useConfigStore((state) => state.config);

    useEffect(() => {
        // A theme swap paints the target inside its update callback. Repainting
        // from the optimistic store write here would start colour transitions
        // before the reveal, and the resulting half-faded frame is what the
        // frozen snapshot would show.
        if (isThemeSwapInProgress()) return;

        applyTheme(resolveTheme(config));
        applyColorOverrides(config);
        applyFontFamily(config);
    }, [config]);

    /**
     * Custom background picture, painted on the app root so every panel keeps
     * its own surface above it. `cover` + the stored focus point reproduces the
     * crop chosen in the settings preview.
     */
    const backgroundUrl = useBackgroundImageUrl();

    // "Follow the system" mode: re-apply when the OS switches, but only while
    // that mode is on — an explicit light/dark choice must not be overridden.
    // Colour overrides are per mode, so they have to follow the same switch.
    useEffect(
        () =>
            watchSystemTheme((dark) => {
                if (useConfigStore.getState().config?.follow_system_theme !== true) return;

                applyTheme(dark);
                applyColorOverrides(useConfigStore.getState().config);
            }),
        [],
    );

    // Losing focus is a strong signal that the user is done with this window;
    // flush then, and again when the window is hidden behind another one.
    useEffect(() => {
        const flush = () => {
            const editor = useConfigStore.getState().config?.editor;
            if (editor?.autosaveEnabled === false || editor?.autosaveOnBlur === false) return;
            void flushAll().catch((error) => log.error("Failed to flush documents on blur", error));
        };

        const onVisibilityChange = () => {
            if (document.visibilityState === "hidden") flush();
        };

        window.addEventListener("blur", flush);
        document.addEventListener("visibilitychange", onVisibilityChange);

        return () => {
            window.removeEventListener("blur", flush);
            document.removeEventListener("visibilitychange", onVisibilityChange);
        };
    }, []);

    /**
     * Flushes pending autosaves before the window closes.
     *
     * The close is cancelled first and re-issued through `destroy()` once the
     * writes settle: awaiting inside `onCloseRequested` without preventing the
     * default would let the webview close while a save is mid-flight.
     */
    useEffect(() => {
        const window = getCurrentWindow();
        let unlisten: (() => void) | null = null;
        let disposed = false;
        let closing = false;

        void window
            .onCloseRequested(async (event) => {
                if (closing) return;

                event.preventDefault();
                closing = true;

                try {
                    await flushAll();

                    // A failed write would otherwise lose the buffer silently
                    // when the webview goes away.
                    if (hasDirtyDocuments()) {
                        const discard = await confirmDialog({
                            title: i18n.t("ave.exit.title"),
                            content: i18n.t("ave.exit.content"),
                            confirmText: i18n.t("ave.exit.discard"),
                            highlight: "cancel",
                            danger: "confirm",
                            closable: false,
                        });

                        if (!discard) {
                            closing = false;
                            return;
                        }
                    }
                } catch (error) {
                    log.error("Failed to flush documents before exit", error);
                    closing = false;
                    return;
                }

                // Only the workspace that is open survives the run; the visits
                // in between were temporary and must not come back.
                finalizeWorkspaceSessions();

                await window.destroy();
            })
            .then((off) => {
                unlisten = off;
                if (disposed) off();
            });

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, []);

    return (
        <div
            className="ave-app"
            style={
                backgroundUrl === null
                    ? undefined
                    : backgroundImageStyle(
                          backgroundUrl,
                          {
                              x: config?.background_image_x ?? 50,
                              y: config?.background_image_y ?? 50,
                          },
                          config?.background_opacity ?? 100,
                      )
            }
        >
            <AveTopbar />
            <AveSidebar />
            <AveContent />
            <AveFooter />
            <AveDialog />
            <AveContextMenu />
            <AveNotification />
        </div>
    );
}

export default App;
