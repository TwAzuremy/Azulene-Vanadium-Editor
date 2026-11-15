import "./ave-window-control.scss";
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
 * Minimum gap between two `isMaximized()` reads during a resize burst.
 *
 * The state only changes when the window is snapped or dragged, so sampling
 * ~8×/s instead of once per `resize` event (which fires per frame) loses
 * nothing, while dropping the IPC traffic to a trickle.
 */
const RESIZE_SYNC_INTERVAL_MS = 120;

/**
 * Lazily resolve the current webview's OS window handle on first use, caching
 * the result — including a failed lookup.
 *
 * `getCurrentWindow()` throws outside a Tauri runtime (plain browser, Jest,
 * Storybook), so eager evaluation at module scope would make this file
 * un-importable in those contexts. Caching keeps the hot path synchronous; the
 * window label is stable for the page's lifetime, so one entry suffices. All
 * methods on the returned handle are async and reject if the window is already
 * gone (closed mid-call).
 */
let cachedWindow: ReturnType<typeof getCurrentWindow> | null | undefined;
function getAppWindow(): ReturnType<typeof getCurrentWindow> | null {
    if (cachedWindow !== void 0) return cachedWindow;
    try {
        cachedWindow = getCurrentWindow();
    } catch {
        cachedWindow = null;
    }
    return cachedWindow;
}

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

    log.debug("Maximized state changed:", maximized);
    store.update({ is_maximized: maximized }).catch((e) => {
        log.error("Failed to sync maximized state:", e);
    });
};

/**
 * Reads the OS maximize state and forwards it to {@link syncMaximized}.
 *
 * The caller throttles: `resize` fires per frame while dragging. `seq` guards
 * ordering — a slow read that resolves after a newer one is dropped instead of
 * flickering the icon back to the previous state.
 */
let maximizeReadSeq = 0;

function readMaximized(): void {
    const win = getAppWindow();
    if (!win) return;

    const seq = ++maximizeReadSeq;

    void win
        .isMaximized()
        .then((maximized) => {
            if (seq === maximizeReadSeq) syncMaximized(maximized);
        })
        .catch((e) => log.error("Failed to read the maximized state:", e));
}

function AveWindowControl() {
    // `config !== null` means the store has loaded *something*; a missing
    // optional field (e.g. `is_maximized?: boolean`) is then handled by the
    // `?? false` below, instead of being conflated with "still loading".
    const loaded = useConfigStore((s) => s.config !== null);
    const isMaximized = useConfigStore((s) => s.config?.is_maximized ?? false);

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

        const win = getAppWindow();
        if (!win) return; // No Tauri runtime (browser / test) — nothing to observe.

        // Tauri's `onResized` is async, so the returned unlisten is not available
        // synchronously; `disposed` covers unmounting mid-registration.
        let disposed = false;
        let unlisten: (() => void) | undefined;

        let trailing: ReturnType<typeof setTimeout> | undefined;
        let lastRead = 0;

        /**
         * Leading + trailing throttle: the first event of a burst reads at once,
         * so a double click maximize flips the icon immediately; subsequent
         * frames collapse into one read per interval, and the burst's final
         * state is read once more after it settles.
         */
        const requestRead = () => {
            const elapsed = performance.now() - lastRead;

            if (elapsed >= RESIZE_SYNC_INTERVAL_MS) {
                lastRead = performance.now();
                readMaximized();
                return;
            }

            if (trailing !== void 0) clearTimeout(trailing);
            trailing = setTimeout(() => {
                trailing = void 0;
                lastRead = performance.now();
                readMaximized();
            }, RESIZE_SYNC_INTERVAL_MS - elapsed);
        };

        void (async () => {
            // Order matters: register the listener **first**, then query the
            // current state. Any event between "page loads" and "listener
            // registered" would otherwise be lost; events arriving *during*
            // registration are caught by the listener, and a duplicate query is
            // a no-op through `syncMaximized`.
            const stop = await win.onResized(requestRead);
            // Unmounted while waiting: the listener must not outlive the component.
            if (disposed) return stop();

            unlisten = stop;
            // Reconcile with the real window state; also starts the throttle
            // window so an immediate post-mount resize does not double-read.
            lastRead = performance.now();
            readMaximized();
        })();

        return () => {
            disposed = true;
            unlisten?.();

            if (trailing !== void 0) {
                clearTimeout(trailing);
                trailing = void 0;
            }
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
            // was no visible transition to animate. `overwrite: "auto"` here too,
            // so a fast state flip that lands before the snap runs cannot leave a
            // stale tween alive on the same (target, property) pair.
            if (isFirstRender.current) {
                isFirstRender.current = false;
                gsap.set(hideEl, { opacity: 0, scale: 0.5, overwrite: "auto" });
                gsap.set(showEl, { opacity: 1, scale: 1, overwrite: "auto" });
                return;
            }

            // Later state changes: crossfade, both tweens starting at 0 so they
            // run in parallel; `back.out(1.5)` gives the appearing icon a slight
            // overshoot.
            //
            // `overwrite: "auto"` (via `defaults`) kills prior tweens on the same
            // (target, property) pair, so spamming maximize / unmaximize cannot
            // stack two crossfades fighting over the same two icons. Without it,
            // `useGSAP`'s default `revertOnUpdate: false` would leave the old
            // timeline alive and produce a visible flicker.
            gsap.timeline({ defaults: { overwrite: "auto" } })
                .to(hideEl, { opacity: 0, scale: 0.5, duration: 0.2, ease: "power2.inOut" }, 0)
                .to(showEl, { opacity: 1, scale: 1, duration: 0.25, ease: "back.out(1.5)" }, 0);
        },
        { dependencies: [isMaximized, loaded] },
    );

    // Handlers only call the OS method and log failures. Maximize deliberately
    // does not write to the store: the resize listener is the single writer, and
    // writing here would race with it and double-write. Minimize/close have no
    // state to observe (minimize is transient, close terminates the app).
    // `?.` short-circuits in non-Tauri contexts; no-op is the right behavior there.
    const minimize = () => {
        log.debug("Minimizing the window.");
        getAppWindow()
            ?.minimize()
            .catch((e) => log.error("Failed to minimize the window:", e));
    };
    const close = () => {
        log.info("Closing the window.");
        getAppWindow()
            ?.close()
            .catch((e) => log.error("Failed to close the window:", e));
    };
    const toggleMaximize = () => {
        log.debug("Toggling the maximized state.");
        getAppWindow()
            ?.toggleMaximize()
            .catch((e) => log.error("Failed to toggle the maximized state:", e));
    };

    return (
        <div className="ave-window-control">
            <AveTooltip placement={"bottom"} tip={<AveText tKey={"ave.app.window.minimize"} />}>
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
                        tKey={isMaximized ? "ave.app.window.restore" : "ave.app.window.maximize"}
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
                            <span className="ave-window-control__icon-stack" aria-hidden="true">
                                <span ref={maxIconRef} className="ave-window-control__icon-layer">
                                    <AveIcon name="maximize" />
                                </span>
                                <span ref={unmaxIconRef} className="ave-window-control__icon-layer">
                                    <AveIcon name="unmaximize" />
                                </span>
                            </span>
                        ) : (
                            // Same wrapper as the loaded case, just empty, so only
                            // its contents change once the icons appear.
                            <span className="ave-window-control__icon-stack ave-window-control__icon-stack--placeholder" />
                        )
                    }
                    clickAnimate={"off"}
                    onClick={toggleMaximize}
                />
            </AveTooltip>
            <AveTooltip placement={"bottom"} tip={<AveText tKey={"ave.app.window.close"} />}>
                <AveButton
                    className={"ave-window-control__close"}
                    clickAnimate={"off"}
                    icon={<AveIcon name="close" />}
                    onClick={close}
                />
            </AveTooltip>
        </div>
    );
}

export default AveWindowControl;
