import "./window-control.scss";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { useConfigStore } from "@/stores/config.ts";
import { log } from "@/log/log.ts";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";

/**
 * The current webview's OS window handle, resolved once at module scope: the
 * calling webview's label is stable for the page's lifetime, so a per-render
 * lookup is wasted. All methods are async and reject if the window is already
 * gone (closed mid-call).
 */
const appWindow = getCurrentWindow();

/**
 * Writes the observed maximize state to the store, only when it changed.
 *
 * That check is the throttle that makes the `onResized` listener safe: it fires
 * on every frame of a manual resize, and each `update()` is an IPC round-trip
 * plus a disk write. Runs outside React, hence `getState()`. Errors are logged
 * and swallowed so a failed persist cannot break the listener chain; the OS
 * state is still correct, only the stored preference is stale.
 */
const syncMaximized = (maximized: boolean) => {
    const store = useConfigStore.getState();
    // `?? false` covers the preload case (`config` still `null`): treat the
    // baseline as "not maximized" so a fresh launch does not write a value
    // before the initial `load()` has populated the store.
    if ((store.config?.is_maximized ?? false) === maximized) return;
    store.update({ is_maximized: maximized }).catch((e) => {
        log.error("Failed to sync maximized state:", e);
    });
};

function WindowControl() {
    // `undefined` until the config store finishes loading; the icon and its
    // tooltip text both depend on it.
    const cfg = useConfigStore((s) => s.config?.is_maximized);
    const loaded = cfg !== null && cfg !== void 0;
    const isMaximized = cfg ?? false;

    // Both icons always render, layered in the DOM, and GSAP crossfades between
    // them. Two refs because each animation needs both handles at once.
    const maxIconRef = useRef<HTMLSpanElement>(null);
    const unmaxIconRef = useRef<HTMLSpanElement>(null);

    // Skips the icon animation on the first render where `isMaximized` becomes
    // known — there was no visible transition, so animating would flicker. A
    // ref, not state, because changing it must not re-trigger anything.
    const isFirstRender = useRef(true);

    // Guarded by `loaded` so we do not start listening before the store has an
    // initial value: a value derived from a half-loaded store would produce a
    // spurious "changed" write on the first event.
    useEffect(() => {
        if (!loaded) return;

        // Tauri's `onResized` is async, so the returned unlisten is not available
        // synchronously; `disposed` covers unmounting mid-registration.
        let disposed = false;
        let unlisten: (() => void) | undefined;

        void (async () => {
            // Order matters: register the listener **first**, then query the
            // current state. Any event between "page loads" and "listener
            // registered" would otherwise be lost; events arriving *during*
            // registration are caught by the listener, and a duplicate query is
            // a no-op through `syncMaximized`.
            const stop = await appWindow.onResized(
                () => void appWindow.isMaximized().then(syncMaximized),
            );
            // Unmounted while waiting: the listener must not outlive the component.
            if (disposed) return stop();
            unlisten = stop;
            // Reconcile with the real window state.
            void appWindow.isMaximized().then(syncMaximized);
        })();

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [loaded]);

    // `loaded` is a dependency so the effect re-runs when the store finishes
    // loading — then `isMaximized` is trustworthy and `isFirstRender` suppresses
    // the animation.
    useGSAP(
        () => {
            if (!loaded) return;

            const maxIcon = maxIconRef.current;
            const unmaxIcon = unmaxIconRef.current;
            if (!maxIcon || !unmaxIcon) return;

            // Direction-aware: hide the icon for the *opposite* state, show the one
            // matching the current state, so the timeline stays direction-agnostic.
            const [hideEl, showEl] = isMaximized ? [maxIcon, unmaxIcon] : [unmaxIcon, maxIcon];

            // First render with a known state: snap to the final position — there
            // was no visible transition to animate.
            if (isFirstRender.current) {
                isFirstRender.current = false;
                gsap.set(hideEl, { opacity: 0, scale: 0.5 });
                gsap.set(showEl, { opacity: 1, scale: 1 });
                return;
            }

            // Later state changes: crossfade, both tweens starting at 0 so they run
            // in parallel; `back.out(1.5)` gives the appearing icon a slight
            // overshoot.
            gsap.timeline()
                .to(hideEl, { opacity: 0, scale: 0.5, duration: 0.2, ease: "power2.inOut" }, 0)
                .to(showEl, { opacity: 1, scale: 1, duration: 0.25, ease: "back.out(1.5)" }, 0);
        },
        { dependencies: [isMaximized, loaded] },
    );

    // Handlers only call the OS method and log failures. Maximize deliberately
    // does not write to the store: the resize listener is the single writer, and
    // writing here would race with it and double-write. Minimize/close have no
    // state to observe (minimize is transient, close terminates the app).
    const minimize = () => appWindow.minimize().catch(log.error);
    const close = () => appWindow.close().catch(log.error);
    const toggleMaximize = () => appWindow.toggleMaximize().catch(log.error);

    return (
        <div className="window-control">
            <AveTooltip placement={"bottom"} tip={<AveText tKey={"window-control.minimize"} />}>
                <AveButton
                    clickAnimate={"off"}
                    icon={<AveIcon name="minimize" />}
                    onClick={minimize}
                />
            </AveTooltip>
            <AveTooltip
                placement={"bottom"}
                tip={
                    <AveText
                        tKey={isMaximized ? "window-control.unmaximize" : "window-control.maximize"}
                    />
                }
            >
                <AveButton
                    // Both icons are always rendered once loaded; GSAP owns their
                    // visibility, not React.
                    icon={
                        loaded ? (
                            // `aria-hidden` because the icons are decorative — without
                            // it a screen reader would announce both of them.
                            <span className="icon--stack" aria-hidden="true">
                                <span ref={maxIconRef} className="icon-layer">
                                    <AveIcon name="maximize" />
                                </span>
                                <span ref={unmaxIconRef} className="icon-layer">
                                    <AveIcon name="unmaximize" />
                                </span>
                            </span>
                        ) : (
                            // Same wrapper as the loaded case, just empty, so only
                            // its contents change once the icons appear.
                            <span className="icon--stack" style={{ opacity: 0 }} />
                        )
                    }
                    clickAnimate={"off"}
                    onClick={toggleMaximize}
                />
            </AveTooltip>
            <AveTooltip placement={"bottom"} tip={<AveText tKey={"window-control.close"} />}>
                <AveButton
                    className={"button--close"}
                    clickAnimate={"off"}
                    icon={<AveIcon name="close" />}
                    onClick={close}
                />
            </AveTooltip>
        </div>
    );
}

export default WindowControl;
