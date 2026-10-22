import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";

import "@styles/index.scss";
import {setupI18n} from "@/i18n";
import {useConfigStore} from "@/stores/config.ts";
import {log} from "@/log/log.ts";

(async () => {
    await setupI18n();
})()

useConfigStore.getState().load().catch((err) => log.error(err));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
        <App/>
    </React.StrictMode>
);
