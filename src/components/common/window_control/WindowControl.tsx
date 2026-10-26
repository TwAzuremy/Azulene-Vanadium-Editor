import "./window-control.scss";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { useConfigStore } from "@/stores/config.ts";
import { log } from "@/log/log.ts";

/**
 * The current webview's OS window handle.
 *
 * Resolved once at module scope because `getCurrentWindow()` looks up the
 * window by the calling webview's label, which is stable for the lifetime of
 * the page. Calling it once avoids a per-render lookup.
 *
 * All methods on this handle (`minimize`, `close`, `toggleMaximize`,
 * `onResized`, `isMaximized`) act on the OS window and are asynchronous —
 * they reject if the window is already gone (closed mid-call).
 */
const appWindow = getCurrentWindow();

/**
 * Writes the observed maximize state to the store **only if it changed**.
 *
 * This is the throttle that makes the `onResized` listener safe:
 * `onResized` fires on every frame of a manual resize, and for most of those
 * frames the maximize flag is unchanged (the window is merely being dragged
 * around). Skipping to write when `is_maximized` already matches avoids a
 * stream of no-op `update()` calls — each of which is an IPC round-trip and a
 * disk write on the backend.
 *
 * Reads the current value from `getState()` (not from a hook) because this
 * runs outside React, in the resize listener callback.
 *
 * Errors from `update()` are logged but swallowed: a failed persist must not
 * break the listener chain (which would stop the next resize event from being
 * handled). The window's actual state is still correct; only the stored
 * preference is stale, and the next launch will fall back to the previous
 * value.
 *
 * @param maximized - The current OS window state reported by Tauri.
 */
const syncMaximized = (maximized: boolean) => {
    const store = useConfigStore.getState();
    // Short-circuit when the store already holds this value. The `?? false`
    // covers the preload case where `config` is still `null`: we treat the
    // baseline as "not maximized" so a fresh launch does not write a value
    // before the initial `load()` has populated the store.
    if ((store.config?.is_maximized ?? false) === maximized) return;
    store.update({ is_maximized: maximized })
        .catch((e) => {
            log.error("Failed to sync maximized state:");
            log.error(e);
        });
};

function WindowControl() {
    const { t } = useTranslation();

    // `cfg === null` until the config store finishes loading. Every piece of
    // UI below is conditional on this: the icon and its title depend on a
    // value that is not yet available.
    const cfg = useConfigStore(s => s.config?.is_maximized);
    const loaded = cfg !== null && cfg !== void 0;
    const isMaximized = cfg ?? false;

    // Both icons are always rendered, layered in the DOM; GSAP crossfades
    // between them. Two refs are needed because the *target* of each frame of
    // the animation depends on which direction we are going (max → unmax or
    // unmax → max), and the timeline needs both handles simultaneously.
    const maxIconRef = useRef<HTMLSpanElement>(null);
    const unmaxIconRef = useRef<HTMLSpanElement>(null);

    // Used to skip the icon animation on the very first render where
    // `isMaximized` becomes known — see the module docs ("First-render
    // animation skip"). A ref, not state, because changing it must not
    // re-trigger anything.
    const isFirstRender = useRef(true);

    // --- Window state <-> store sync -------------------------------------
    //
    // Register a resize listener and, once, query the current state. Both
    // paths funnel into `syncMaximized`, which de-duplicates before writing.
    //
    // Guarded by `loaded` so we do not start listening before the store has
    // an initial value: writing a value derived from a half-loaded store
    // would produce a spurious "changed" write on the first event.
    useEffect(() => {
        if (!loaded) return;

        // `disposed` handles the case where the component unmounts while the
        // listener registration is still in flight — Tauri's `onResized` is
        // async, so we cannot assume the returned unlisten is available
        // synchronously.
        let disposed = false;
        let unlisten: (() => void) | undefined;

        void (async () => {
            // Order matters: register the listener **first**, then query the
            // current state. Any event that fires between "page loads" and
            // "listener registered" would otherwise be lost; querying after
            // registration covers that gap, and any event that arrives
            // *during* registration is caught by the listener (a duplicate
            // query would just be a no-op through `syncMaximized`).
            const stop = await appWindow.onResized(() =>
                void appWindow.isMaximized().then(syncMaximized)
            );
            // If we unmounted while waiting, tear the listener down
            // immediately — it must not outlive the component.
            if (disposed) return stop();
            unlisten = stop;
            // Reconcile with the real window state (covers the startup gap
            // above, and any state change between mount and listener).
            void appWindow.isMaximized().then(syncMaximized);
        })();

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [ loaded ]);

    // --- Icon swap animation ---------------------------------------------
    //
    // Crossfade the two layered icons based on `isMaximized`. The dependency
    // array includes `loaded` so the effect re-runs exactly once when the
    // store finishes loading — at that point `isMaximized` is trustworthy and
    // `isFirstRender` suppresses the animation (see module docs).
    useGSAP(() => {
        if (!loaded) return;

        const maxIcon = maxIconRef.current;
        const unmaxIcon = unmaxIconRef.current;
        if (!maxIcon || !unmaxIcon) return;

        // Direction-aware: hide the icon for the *opposite* state, show the
        // one matching the current state. Destructuring as `[hide, show]`
        // keeps the timeline below direction-agnostic.
        const [ hideEl, showEl ] = isMaximized ? [ maxIcon, unmaxIcon ] : [ unmaxIcon, maxIcon ];

        // First render with a known state: snap to final position. See
        // "First-render animation skip" in the module docs — there was no
        // visible transition, so animating would look like a flicker.
        if (isFirstRender.current) {
            isFirstRender.current = false;
            gsap.set(hideEl, { opacity: 0, scale: 0.5 });
            gsap.set(showEl, { opacity: 1, scale: 1 });
            return;
        }

        // Subsequent state changes: crossfade with a slight overshoot on the
        // appearing icon (`back.out(1.5)`) to give the swap a bit of life.
        // Both teens start at 0 so they run in parallel, not sequentially.
        gsap.timeline()
            .to(hideEl, { opacity: 0, scale: 0.5, duration: 0.2, ease: "power2.inOut" }, 0)
            .to(showEl, { opacity: 1, scale: 1, duration: 0.25, ease: "back.out(1.5)" }, 0);
    }, { dependencies: [ isMaximized, loaded ] });

    // --- Button handlers -------------------------------------------------
    //
    // All three call the OS window method and only log on failure. State
    // changes are handled elsewhere:
    // - maximize: `onResized` picks up the new state and writes it to the
    //   store (see the effect above);
    // - minimize/close: no state to observe — minimize is transient and
    //   close terminates the app.
    const minimize = () => appWindow.minimize().catch(log.error);
    const close = () => appWindow.close().catch(log.error);
    // Note: do NOT write to the store here. The button triggers the OS state
    // change; the resize listener is the single writer. Writing directly
    // would race with the listener and could double-write.
    const toggleMaximize = () => appWindow.toggleMaximize().catch(log.error);

    return (
        <div className="window-control">
            <AveButton
                clickAnimate={ "off" }
                icon={ <AveIcon name="minimize" /> }
                title={ t("window-control.minimize") }
                onClick={ minimize }
            />
            <AveButton
                // Both icons are rendered always; the crossfade animation
                // owns their visibility, not React. The `loaded ? ... : ...`
                // branch keeps the DOM shape identical in both cases so the
                // refs are stable — only the inner content changes.
                icon={ loaded ? (
                    // `aria-hidden` because the icon is decorative: the
                    // button's `title` provides the accessible name. Screen
                    // readers would otherwise announce both icons.
                    <span className="icon--stack" aria-hidden="true">
                        <span ref={ maxIconRef } className="icon-layer">
                            <AveIcon name="maximize" />
                        </span>
                        <span ref={ unmaxIconRef } className="icon-layer">
                            <AveIcon name="unmaximize" />
                        </span>
                    </span>
                ) : (
                    // Placeholder during load: an empty stack at opacity 0
                    // reserves the button's layout so the title bar does not
                    // jump once the icon appears.
                    <span className="icon--stack" style={ { opacity: 0 } } />
                ) }
                clickAnimate={ "off" }
                // Title is state-dependent: "Maximize" when the window is
                // normal, "Restore" when it is maximized. Users get the
                // tooltip that matches what the next click will do.
                title={ t(isMaximized ? "window-control.unmaximize" : "window-control.maximize") }
                onClick={ toggleMaximize }
            />
            <AveButton
                className={ "button--close" }
                clickAnimate={ "off" }
                icon={ <AveIcon name="close" /> }
                title={ t("window-control.close") }
                onClick={ close }
            />
        </div>
    );
}

export default WindowControl;