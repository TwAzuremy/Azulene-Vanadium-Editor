import "./ave-app.scss";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import AveTopbar from "@layout/topbar/AveTopbar.tsx";
import AveSidebar from "@layout/sidebar/AveSidebar.tsx";
import AveContent from "@layout/content/AveContent.tsx";
import AveFooter from "@layout/footer/AveFooter.tsx";
import AveDialog from "@ui/dialog/AveDialog.tsx";
import AveContextMenu from "@ui/context-menu/AveContextMenu.tsx";
import AveNotification from "@ui/notification/AveNotification.tsx";
import { notification } from "@/stores/notification.ts";
import { useConfigStore } from "@/stores/config.ts";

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

    return (
        <div className="ave-app">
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
