import "./ave-sidebar.scss";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import React, { useEffect, useRef } from "react";
import { getVersion } from "@tauri-apps/api/app";
import AveButton from "@ui/button/AveButton.tsx";
import AveIconToggleButton from "@ui/button/AveIconToggleButton.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { log } from "@/log/log.ts";
import { getRootVar } from "@features/element/cssUtils.ts";
import { stringToMilliseconds } from "@features/convert/stringTo.ts";
import { getElementCenter } from "@features/element/elementCalc.ts";
import AveText from "@ui/text/AveText.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";

const LOGO = `${ import.meta.env.BASE_URL }azulene.svg`;

/**
 * Switches the app theme (light ↔ dark) with a circular reveal animation
 * originating from `element`.
 *
 * Uses the View Transitions API: the theme attribute is changed inside
 * `startViewTransition`, then the new snapshot is revealed by animating its
 * `clip-path` from a zero-radius circle at `element`'s center to a circle
 * large enough to cover the viewport. The radius is the distance from that
 * center to the farthest viewport corner.
 *
 * Does nothing if `element` is `null`.
 *
 * @param element - The element to animate *from* (the theme toggle button).
 *   Passed explicitly rather than read from a ref inside this function so the
 *   function has no hidden dependency on component state.
 * @param checked - `true` for dark theme, `false` for light.
 *
 * @remarks
 * Requires support for `document.startViewTransition` and animatable
 * `::view-transition-new(root)`. Duration comes from
 * `--duration-theme-swtich` (existing typo), with a 300 ms fallback. The
 * fallback also fires when the variable resolves to `0`, since `||` treats
 * `"0"`-derived durations as falsy.
 */
function switchTheme(element: HTMLElement | null, checked: boolean): void {
    const el = element;
    if (!el) return;

    const transition = document.startViewTransition(() => {
        document.documentElement.dataset.theme = checked ? "dark" : "light";
    });

    transition.ready.then(() => {
        const { x, y } = getElementCenter(el);

        /**
         * Calculate the radius of the circle (AB) for the transition animation.
         * ```
         * ┌────────────────────────────────┐
         * │      A                         │
         * │      ⨀─────────────────────────⨀
         * │      │                         │
         * │      │                         │
         * │      │                         │
         * │      │                         │
         * └──────⨀─────────────────────────⨀ B
         * ```
         *
         * Farthest corner from the center: max horizontal / vertical
         * distance on each axis, then Pythagoras. Ensures the circle
         * covers the whole viewport at the end.
         */
        const radius = Math.sqrt(
            Math.max(x, window.innerWidth - x) ** 2 + Math.max(y, window.innerHeight - y) ** 2
        );

        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius <= 0) {
            log.warn("Invalid geometry, skip animation");

            return;
        }

        // Animate the *new* snapshot's clip-path from nothing to the full
        // circle, producing the expanding reveal.
        document.documentElement.animate(
            {
                clipPath: [
                    // Transition from a circle with radius 0 to a circle with the calculated radius
                    `circle(0 at ${ x }px ${ y }px)`,
                    `circle(${ radius }px at ${ x }px ${ y }px)`,
                ]
            },
            {
                duration: stringToMilliseconds(
                    getRootVar("--duration-theme-swtich")
                ) || 300,
                // Target the incoming snapshot, not the outgoing one.
                pseudoElement: "::view-transition-new(root)"
            }
        );
    }).catch((e) => {
        log.error("view-transition ready rejected:");
        log.error(e);
    });
}

function AveSidebar() {
    const cfg = useConfigStore(s => s.config?.is_dark);
    const [ version, setVersion ] = React.useState<string>("");
    // Ref to the toggle button — used as the animation origin. Explicitly
    // typed so `switchTheme` receives an `HTMLElement | null` rather than
    // `unknown`. Forwarded through `AveIconToggleButton`'s `ref`, which points
    // at the outer `<label>`.
    const themeButtonRef = useRef<HTMLLabelElement>(null);
    // Fallback to `false` (light) when the config is not loaded yet, so the
    // toggle renders in a defined state instead of flickering on load.
    const isDark = cfg ?? false;

    /**
     * One-shot latch for the initial theme application.
     *
     * `false` until either (a) the initialization effect applies the persisted
     * theme for the first time, or (b) the user toggles the theme. Once
     * `true`, the initialization effect never runs again — the document
     * theme is owned by {@link syncTheme} from that point on.
     *
     * Set in **two** places on purpose:
     *
     * 1. **Initialization effect** — after applying the persisted `is_dark`
     *    on first load, so later `is_dark` changes (e.g. user toggles) do not
     *    re-run the initialization and clobber the toggle's animation.
     * 2. **`syncTheme`** — *before* to write is dispatched, so the
     *    initialization effect cannot fire between the user's click and the
     *    store update landing. Without this, a user who toggles the theme
     *    while the config is still loading would trigger the effect on the
     *    following render: it would see the just-updated `is_dark`, apply the
     *    theme instantly, and then the animation would try to animate from an
     *    already-applied state. Latching in `syncTheme` makes the user's
     *    explicit choice win over the effect, regardless of timing.
     */
    const didInitTheme = useRef(false);

    /**
     * Persists `dark` to the store, then plays the reveal animation.
     *
     * To write is awaited: only on success does the animation run, so a
     * failed persist leaves both the document theme and the visual state
     * unchanged. Errors are logged (not surfaced) — a failed theme write is a
     * degraded experience, not an operation the user can meaningfully retry.
     *
     * ## Order of operations
     *
     * 1. **Latch {@link didInitTheme} first.** This happens *before* to
     *    write, deliberately: the moment the user has made an explicit choice,
     *    the initialization effect should be disarmed, even if to write is
     *    still in flight. See {@link didInitTheme} for the race this avoids.
     * 2. Dispatch to write to the store (`update`). The backend persists the
     *    value; the store updates only on success.
     * 3. On success, run {@link switchTheme} from the toggle button. The
     *    animation is sequenced *after* the write so the DOM is still on the
     *    old theme when `startViewTransition` snapshots it — animating before
     *    to write would capture the new theme as the "before" state and the
     *    reveal would be invisible.
     *
     * Uses `getState()` rather than the render-scope store hook because this
     * is called from an event handler; subscribing here would cause an
     * unnecessary re-render on every unrelated config change.
     *
     * @param dark - The theme the user selected.
     */
    function syncTheme(dark: boolean): void {
        const store = useConfigStore.getState();
        // Disarm the initialization effect before dispatching to write — the
        // user's explicit choice supersedes the effect, even while to write
        // is in flight. See `didInitTheme` for the full rationale.
        didInitTheme.current = true;

        store.update({ is_dark: dark })
            // Only animate after the value is persisted — see the
            // "Why the animation starts *after* the store update" note in the
            // component docs.
            .then(() => switchTheme(themeButtonRef.current, dark))
            .catch((e) => {
                log.error("Failed to sync theme state:");
                log.error(e);
            });
    }

    // Fetch the app version once on mount. No cleanup needed: `setVersion`
    // on an unmounted component is a no-op in React 18+ (the warning was
    // removed), and this component lives for the app's lifetime anyway.
    useEffect(() => {
        getVersion().then(setVersion);
    }, []);

    useEffect(() => {
        // Skip until the config has loaded, and only ever run once.
        if (!cfg || didInitTheme.current) return;
        didInitTheme.current = true;

        document.documentElement.dataset.theme = isDark ? "dark" : "light";
    }, [ cfg ]);

    return (
        <aside className={ "ave-sidebar" }>
            <header className={ "ave-title" }>
                <img className={ "ave-title__logo" } src={ LOGO } alt="LOGO" draggable={ false } />
                <h2 className={ "ave-title__text" }>
                    <AveText tKey={ "app.name" } canSelect={ false } />
                </h2>
            </header>
            <div className={ "__flex--blank" }>
                {/* TODO: File Explorer */ }
            </div>
            <AveDivider />
            <footer className={ "ave-sidebar__footer" }>
                <AveIcon className={ "version-icon" } name={ "version" } size={ "small" } />
                <AveText className={ "ave-version" } tKey={ version } noTranslate={ true } />
                <div className={ "__flex--blank" }></div>
                <AveTooltip tip={ <AveText tKey={ isDark ? "app.switch-theme.2light" : "app.switch-theme.2dark" } /> }>
                    <AveIconToggleButton
                        size={ "small" }
                        icon={ <AveIcon name={ "moon" } size={ "small" } /> }
                        activeIcon={ <AveIcon name={ "sun" } size={ "small" } /> }
                        isActive={ isDark }
                        onChecked={ syncTheme }
                        ref={ themeButtonRef }
                    />
                </AveTooltip>
                <AveTooltip tip={ <AveText tKey={ "app.settings" } /> }>
                    <AveButton
                        className={ "ave-button__settings" }
                        icon={ <AveIcon name={ "settings" } size={ "small" } /> }
                        variant={ "primary" }
                        size={ "small" }
                    />
                </AveTooltip>
            </footer>
        </aside>
    );
}

export default AveSidebar;