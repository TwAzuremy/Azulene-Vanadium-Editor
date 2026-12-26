import "./ave-sidebar.scss";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import React, { useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import AveButton from "@ui/button/AveButton.tsx";
import AveAsyncActionButton, {
    type AveAsyncActionState,
} from "@ui/button/AveAsyncActionButton.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { log } from "@/log/log.ts";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";
import { getElementCenter } from "@lib/dom/element.ts";
import { applyTheme, resolveTheme, setThemeSwapInProgress } from "@features/theme/theme.ts";
import { applyColorOverrides } from "@features/theme/colors.ts";
import AveText from "@ui/text/AveText.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import { dialog } from "@/stores/dialog.ts";
import AveSettings from "@layout/settings/AveSettings.tsx";
import AveExplorer from "@/components/common/explorer/AveExplorer";
import { useTranslation } from "react-i18next";
import { notification } from "@/stores/notification.ts";

const LOGO = `${import.meta.env.BASE_URL}azulene.svg`;

/**
 * Switches the app theme (light ↔ dark) with a circular reveal originating at
 * `element`; no-op when `element` is `null`.
 *
 * Callers must have applied the target theme to `<html>` already (the config
 * store's mirror effect in `App` does this): the reveal snapshots whatever the
 * DOM shows when `startViewTransition` is called, so the outgoing theme is
 * restored for that snapshot and the target is repainted inside the update
 * callback, in the same frame.
 *
 * View Transitions API: the theme attribute is changed inside
 * `startViewTransition`, then the new snapshot's `clip-path` grows from a
 * zero-radius circle at the element center to one covering the viewport.
 * Duration: `--duration-base`, 300 ms fallback (the `||` also catches a
 * `0` duration). Requires `document.startViewTransition` and an animatable
 * `::view-transition-new(root)`; without the API the target theme is applied
 * directly, so the switch still happens without the reveal.
 *
 * `element` is passed in rather than read from a ref here, keeping the helper
 * free of component state.
 */
function switchTheme(element: HTMLElement | null, checked: boolean): void {
    const el = element;
    if (!el) {
        setThemeSwapInProgress(false);

        return;
    }

    // No API: nothing to animate and the update callback would never run, so
    // apply the target here instead of leaving `<html>` on a restored theme.
    if (typeof document.startViewTransition !== "function") {
        applyTheme(checked);
        applyColorOverrides(useConfigStore.getState().config);
        setThemeSwapInProgress(false);
        log.info("Switch theme to:", checked ? "dark" : "light");

        return;
    }

    // `syncTheme` claimed the document theme before the optimistic store write,
    // so `App`'s mirror effect skipped the repaint and `<html>` should still be
    // on the outgoing theme. The restore stays as a guard for any other writer
    // (e.g. the system-theme listener firing in between): a snapshot taken from
    // the target theme would animate between two identical images and the
    // circle would vanish.
    //
    // Only a known binary value is rewritten: `data-theme` may grow other
    // values later, and overwriting them here would fight the resolver.
    const outgoing = checked ? "light" : "dark";
    if (document.documentElement.dataset.theme === (checked ? "dark" : "light")) {
        applyTheme(outgoing === "dark");
    }

    // The reveal is the circle, and only the circle. Any element that still has
    // a colour transition would otherwise cross-fade on its own schedule inside
    // the frozen new snapshot — the button beside the switch appearing to turn
    // on its own. `index.scss` mutes transitions for as long as the flag is up.
    document.documentElement.dataset.themeSwitching = "true";

    let muted = true;
    const unmuteThemeSwap = () => {
        if (!muted) return;

        muted = false;
        delete document.documentElement.dataset.themeSwitching;
        setThemeSwapInProgress(false);
    };

    const transition = document.startViewTransition(() => {
        const theme = checked ? "dark" : "light";

        applyTheme(checked);
        // Per-mode colour overrides have to travel with the palette, inside the
        // muted window; `App`'s mirror effect skips this write while the swap
        // owns the document theme.
        applyColorOverrides(useConfigStore.getState().config);

        // Force the style recalc while transitions are still muted. Without it
        // the recalc can run after the snapshot phase — by then the flag is
        // gone — and every element with a colour transition starts fading on
        // its own schedule inside the frozen new frame. The button next to the
        // switch was exactly that: a 300ms fade the circle merely uncovered.
        void getComputedStyle(document.documentElement).backgroundColor;

        log.info("Switch theme to:", theme);
    });

    // `ready` resolves only once the new snapshot has been captured, so the
    // palette it froze is final by the time transitions come back; unmuting at
    // `updateCallbackDone` raced that capture. `finished` and the callback's
    // failure path cover a skipped or aborted swap.
    transition.ready.then(unmuteThemeSwap, unmuteThemeSwap);
    transition.finished.then(unmuteThemeSwap, unmuteThemeSwap);
    transition.updateCallbackDone.catch(unmuteThemeSwap);

    // A swap the compositor never runs (hidden window) settles none of the
    // above; the late call is a no-op once the flag is already gone.
    setTimeout(unmuteThemeSwap, 1500);

    transition.ready
        .then(() => {
            const { x, y } = getElementCenter(el);

            // Circle radius = distance from the center to the farthest viewport
            // corner (per-axis max, then Pythagoras), so it covers the viewport.
            const radius = Math.sqrt(
                Math.max(x, window.innerWidth - x) ** 2 + Math.max(y, window.innerHeight - y) ** 2,
            );

            if (
                !Number.isFinite(x) ||
                !Number.isFinite(y) ||
                !Number.isFinite(radius) ||
                radius <= 0
            ) {
                log.warn("Invalid geometry, skip animation");

                return;
            }

            // Animate the *new* snapshot's clip-path, producing the reveal.
            // The easing is the spring token itself: a sampled `linear()` curve
            // already carries its overshoot, which is invisible on a circle that
            // is already wider than the viewport by then.
            document.documentElement.animate(
                {
                    clipPath: [
                        `circle(0 at ${x}px ${y}px)`,
                        `circle(${radius}px at ${x}px ${y}px)`,
                    ],
                },
                {
                    duration: stringToMilliseconds(getCssVar("--spring-grow-duration")) || 420,
                    easing: getCssVar("--spring-grow").trim() || "ease-out",
                    pseudoElement: "::view-transition-new(root)",
                },
            );
        })
        .catch((e) => log.error("Failed to run the theme switch animation:", e));
}

/**
 * Icon of the theme toggle, keyed by the theme the button switches *to*.
 *
 * Both statuses are icon-only (no `textKey`), so `AveAsyncActionButton` renders
 * the square glyph target the sidebar had before: a muted icon that turns brand
 * on hover. The tooltip and `aria-label` carry the label.
 */
const THEME_STATES = {
    light: { icon: "moon", iconSize: "small" },
    dark: { icon: "sun", iconSize: "small" },
} satisfies Record<"light" | "dark", AveAsyncActionState>;

function AveSidebar() {
    const { t } = useTranslation();
    const cfg = useConfigStore((s) => s.config);
    const [version, setVersion] = React.useState<string>("");
    // `false` (light) until the config loads — a defined state instead of a flicker.
    // Follows the system while that mode is on.
    const isDark = resolveTheme(cfg);
    // The toggle names the mode it switches *to*. It is also the accessible name,
    // because the button renders icon-only.
    const themeActionKey = isDark ? "ave.sidebar.theme.to-light" : "ave.sidebar.theme.to-dark";

    /**
     * Persists the theme, then plays the reveal — the animation only runs after
     * the store write succeeds, so a failed write leaves the document theme
     * unchanged. Errors are logged, not surfaced. Uses `getState()` because this
     * runs in an event handler, where subscribing would re-render on every
     * unrelated config change.
     *
     * `origin` is the element the reveal grows from, captured at click time: the
     * button is no longer reachable once the write resolves.
     */
    function syncTheme(dark: boolean, origin: HTMLElement): void {
        const store = useConfigStore.getState();
        log.debug("Persisting the theme:", dark ? "dark" : "light");

        // Claim the document theme before the optimistic write: the store
        // notifies React synchronously, and a mirror repaint in that window
        // would start the very colour transitions the reveal is meant to hide.
        setThemeSwapInProgress(true);

        store
            .update({ is_dark: dark, follow_system_theme: false })
            .then(() => {
                log.debug("Theme persisted:", dark ? "dark" : "light");

                // The save is done; a missing View Transitions API must not be
                // reported as a failed save.
                try {
                    switchTheme(origin, dark);
                } catch (e) {
                    setThemeSwapInProgress(false);
                    log.error("Failed to start the theme switch animation:", e);
                }
            })
            .catch((e) => {
                setThemeSwapInProgress(false);
                log.error("Failed to sync theme state:", e);
                notification.error(t("ave.notification.settings.save-failed"));
            });
    }

    // Fetch the version once on mount; no cleanup needed — the component lives
    // for the app's lifetime and a late `setVersion` is a no-op in React 18+.
    useEffect(() => {
        getVersion()
            .then((v) => {
                log.debug("Application version:", v);
                setVersion(v);
            })
            .catch((e) => log.error("Failed to read the application version:", e));
    }, []);

    // One-shot: the persisted theme is applied before the first render in
    // `src/main.tsx`, so nothing here needs to touch the document theme until
    // the user toggles it.

    /**
     * Makes a click on the sidebar (including a non-focusable tree row) give
     * the keyboard context to the sidebar, so Ctrl+Z can undo a deletion.
     * Interactive controls keep their own focus behaviour.
     */
    function focusSidebarFromPointer(event: React.PointerEvent<HTMLElement>) {
        const target = event.target;

        if (
            target instanceof HTMLElement &&
            target.closest("input, textarea, select, button, a, [contenteditable='true']")
        ) {
            return;
        }

        event.currentTarget.focus({ preventScroll: true });
    }

    /**
     * Opens the settings dialog.
     *
     * Uses the {@link dialog} facade rather than the hook — this is an event
     * handler, so there is nothing to subscribe to. The dialog resolves with no
     * meaningful value; `close` is passed through so AveSettings can dismiss it.
     */
    async function openSettings() {
        log.debug("Opening the settings dialog.");

        try {
            const result = await dialog.showModal({
                // A DialogRender (not a ReactNode) so `close` can be handed to
                // AveSettings, which commits its result through it.
                content: ({ close }) => <AveSettings close={close} />,
            });

            log.debug("Settings dialog closed with result:", result);
        } catch (e) {
            log.error("Failed to open the settings dialog:", e);
        }
    }

    return (
        <aside className={"ave-sidebar"} tabIndex={-1} onPointerDown={focusSidebarFromPointer}>
            <header className={"ave-sidebar__title"}>
                <img
                    className={"ave-sidebar__title-logo"}
                    src={LOGO}
                    alt={"LOGO"}
                    draggable={false}
                />
                <h2 className={"ave-sidebar__title-text"}>
                    <AveText tKey={"ave.app.brand.name"} canSelect={false} />
                </h2>
            </header>
            <AveExplorer />
            <AveDivider />
            <footer className={"ave-sidebar__footer"}>
                <AveIcon className={"ave-sidebar__version-icon"} name={"version"} size={"small"} />
                <AveText className={"ave-sidebar__version"} tKey={version} noTranslate={true} />
                <div className={"ave-flex-blank"}></div>
                <AveTooltip tip={<AveText tKey={themeActionKey} />}>
                    <AveAsyncActionButton
                        size={"small"}
                        status={isDark ? "dark" : "light"}
                        states={THEME_STATES}
                        aria-label={t(themeActionKey)}
                        onClick={(event) => syncTheme(!isDark, event.currentTarget)}
                    />
                </AveTooltip>
                <AveTooltip tip={<AveText tKey={"ave.sidebar.settings"} />}>
                    <AveButton
                        icon={<AveIcon name={"settings"} size={"small"} />}
                        variant={"primary"}
                        size={"small"}
                        onClick={openSettings}
                    />
                </AveTooltip>
            </footer>
        </aside>
    );
}

export default AveSidebar;
