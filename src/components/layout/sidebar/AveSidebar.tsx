import "./ave-sidebar.scss";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import React, { useEffect, useRef } from "react";
import { getVersion } from "@tauri-apps/api/app";
import AveButton from "@ui/button/AveButton.tsx";
import AveIconToggleButton from "@ui/button/AveIconToggleButton.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { log } from "@/log/log.ts";
import { getCssVar } from "@features/element/cssUtils.ts";
import { stringToMilliseconds } from "@features/convert/stringTo.ts";
import { getElementCenter } from "@features/element/elementCalc.ts";
import AveText from "@ui/text/AveText.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import { dialog } from "@/stores/dialog.ts";
import AveSettings from "@layout/settings/AveSettings.tsx";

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
                    getCssVar("--duration-theme-swtich")
                ) || 300,
                // Target the incoming snapshot, not the outgoing one.
                pseudoElement: "::view-transition-new(root)"
            }
        );
    }).catch(log.error);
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
     * Persists `dark` to the store, then plays the reveal animation.
     *
     * To write is awaited: only on success does the animation run, so a
     * failed persist leaves both the document theme and the visual state
     * unchanged. Errors are logged (not surfaced) — a failed theme write is a
     * degraded experience, not an operation the user can meaningfully retry.
     *
     * Uses `getState()` rather than the render-scope store hook because this
     * is called from an event handler; subscribing here would cause an
     * unnecessary re-render on every unrelated config change.
     *
     * @param dark - The theme the user selected.
     */
    function syncTheme(dark: boolean): void {
        const store = useConfigStore.getState();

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

    // Apply the persisted theme on first successful config load.
    //
    // Guarded by a ref, not by the `cfg` dependency alone: `cfg` is a new
    // object on every store update, so an unguarded effect would re-apply the
    // theme whenever any *other* config field changed — clobbering the
    // document theme if the user had toggled it in the same render cycle.
    // One-shot semantics are intentional: after the initial application, the
    // document theme is owned by `syncTheme`.
    //
    // Depends only on `cfg` (the loaded/unloaded signal). `isDark` is read
    // inside but not listed: at the moment the guard passes, `isDark` has just
    // been derived from this same `cfg`, so listing it would be redundant and
    // add another re-run path.
    const didInitTheme = useRef(false);
    useEffect(() => {
        if ((cfg === null || cfg === void 0) || didInitTheme.current) return;
        didInitTheme.current = true;

        document.documentElement.dataset.theme = isDark ? "dark" : "light";
    }, [ cfg ]);

    /**
     * Opens the settings dialog and awaits the user's decision.
     *
     * Uses {@link dialog} (the non-React facade) rather than the hook because
     * this is an event handler — no subscription or re-render is needed here.
     *
     * The `<boolean>` type argument is a **claim about the content**, not a
     * guarantee: `dialog.showModal<T>` just casts whatever the dialog closes
     * with to `T`. `ok` is `true`/`false` only if `AveSettings`'s `close` prop is
     * actually invoked with a boolean (`close(true)` on save, `close(false)` on
     * cancel). If it calls bare `close()` — or the user dismisses via ESC/mask,
     * which call `close()` with no argument (see `AveDialog.tsx`'s
     * "Dismiss paths") — `ok` will be `undefined` at runtime while typed as
     * `boolean`. `if (ok)` then silently falls through.
     *
     * For that reason the `T` here should be treated as `boolean | undefined`
     * in practice, or the content's `close` prop should be typed to force a
     * boolean (with a default for dismissal).
     */
    async function openSettings() {
        const ok = await dialog.showModal<boolean>({
            // `content` is a DialogRender (not a ReactNode) specifically so that
            // `close` can be handed to AveSettings — the settings form commits
            // its result through it.
            content: ({ close }) => <AveSettings close={ close } />,
        });

        // TODO: Used as a placeholder, will decide later.
        //
        // Note `ok` is `boolean | undefined` at runtime (see the docs above):
        // `ok === undefined` means the dialog was dismissed (ESC / mask / a
        // subsequent showModal superseding it), not "user chose false". If the
        // eventual behaviour needs to distinguish those, branch on `ok === true`
        // / `ok === false` / `ok === undefined` rather than truthiness.
        if (ok) void 0;
    }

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
                        onClick={ openSettings }
                    />
                </AveTooltip>
            </footer>
        </aside>
    );
}

export default AveSidebar;