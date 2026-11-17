import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";

import "@styles/index.scss";
import { setupI18n } from "@/i18n";
import { useConfigStore } from "@/stores/config.ts";
import { applyTheme } from "@features/theme/theme.ts";
import { log } from "@/log/log.ts";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

if (import.meta.env.DEV) {
    void import("react-scan").then(({ scan }) =>
        scan({ enabled: true, log: false, showToolbar: true }),
    );
}

log.info("Application starting in", import.meta.env.MODE, "mode.");

// Load the configuration before the first render: the theme it holds has to be
// on `<html>` when the page paints, otherwise a dark-theme start flashes light.
// The store records a failure, which `App` turns into a notification; rendering
// light is the only sensible fallback. i18n starts in the stored language below,
// so the first frame is already translated in the right one.
const config = await useConfigStore
    .getState()
    .load()
    .catch(() => null);

if (config !== null) applyTheme(config.is_dark ?? false);

try {
    const instance = await setupI18n(config?.language);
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
