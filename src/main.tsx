import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";

import "@styles/index.scss";
import { setupI18n } from "@/i18n";
import { useConfigStore } from "@/stores/config.ts";
import { log } from "@/log/log.ts";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

if (import.meta.env.DEV) {
    void import("react-scan").then(({ scan }) =>
        scan({ enabled: true, log: false, showToolbar: true }),
    );
}

log.info("Application starting in", import.meta.env.MODE, "mode.");

// Fire-and-forget: the store records the error for UI binding, so this `.catch`
// only prevents an unhandled-rejection warning. `load()` de-duplicates, so a
// component's own `load()` on mount shares this request.
useConfigStore
    .getState()
    .load()
    .catch(() => {
        // The store logs the failure; `App` turns it into a notification.
    });

try {
    const instance = await setupI18n();
    const language = instance.resolvedLanguage ?? instance.language;
    log.info(`i18n initialized in ${language}.`);
} catch (e) {
    log.error("Failed to initialize i18n:", e);
}

gsap.registerPlugin(useGSAP);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
);
