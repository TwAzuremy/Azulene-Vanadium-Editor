import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";

import "@styles/index.scss";
import {setupI18n} from "@/i18n";
import {useConfigStore} from "@/stores/config.ts";
import {log} from "@/log/log.ts";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { scan } from "react-scan";

scan({
    enabled: true,
    log: false,
    showToolbar: true
});

(async () => {
    // Fire-and-forget on purpose — see "Ordering & concurrency" above. The
    // IIFE form is used to `await` inside while still returning control to
    // the module immediately: `(async () => {...})()` starts the async work
    // and yields, rather than blocking evaluation. Equivalent to calling
    // `setupI18n()` without `await`, but makes the intent explicit.
    await setupI18n();
})()

// Fire-and-forget as well, with logging. The store also records the error for
// UI binding; the `.catch` here is primarily to avoid an unhandled promise
// rejection warning. `.load()` de-duplicates concurrent calls, so if a
// component also calls `load()` on mount, this top-level call and the
// component's call share a single IPC request.
useConfigStore.getState().load().catch((err) => log.error(err));

gsap.registerPlugin(useGSAP);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
        <App/>
    </React.StrictMode>
);
