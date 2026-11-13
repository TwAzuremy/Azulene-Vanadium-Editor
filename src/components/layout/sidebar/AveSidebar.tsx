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
import AveExplorer from "@/components/common/explorer/AveExplorer";
import { useTranslation } from "react-i18next";
import { notification } from "@/stores/notification.ts";

const LOGO = `${import.meta.env.BASE_URL}azulene.svg`;

/**
 * Switches the app theme (light ↔ dark) with a circular reveal originating at
 * `element`; no-op when `element` is `null`.
 *
 * View Transitions API: the theme attribute is changed inside
 * `startViewTransition`, then the new snapshot's `clip-path` grows from a
 * zero-radius circle at the element center to one covering the viewport.
 * Duration: `--duration-theme-switch`, 300 ms fallback (the `||` also catches a
 * `0` duration). Requires `document.startViewTransition` and an animatable
 * `::view-transition-new(root)`.
 *
 * `element` is passed in rather than read from a ref here, keeping the helper
 * free of component state.
 */
function switchTheme(element: HTMLElement | null, checked: boolean): void {
    const el = element;
    if (!el) return;

    const transition = document.startViewTransition(() => {
        const theme = checked ? "dark" : "light";

        document.documentElement.dataset.theme = theme;
        // Also mirrored to `localStorage`; nothing reads it back yet, so the
        // store stays the source of truth.
        localStorage.setItem("theme", theme);

        log.info("Switch theme to:", theme);
    });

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
            document.documentElement.animate(
                {
                    clipPath: [
                        `circle(0 at ${x}px ${y}px)`,
                        `circle(${radius}px at ${x}px ${y}px)`,
                    ],
                },
                {
                    duration: stringToMilliseconds(getCssVar("--duration-theme-switch")) || 300,
                    pseudoElement: "::view-transition-new(root)",
                },
            );
        })
        .catch((e) => log.error("Failed to run the theme switch animation:", e));
}

function AveSidebar() {
    const { t } = useTranslation();
    const cfg = useConfigStore((s) => s.config?.is_dark);
    const [version, setVersion] = React.useState<string>("");
    // Animation origin: the toggle button. `ref` on `AveIconToggleButton`
    // points at its outer `<label>`, not the hidden checkbox.
    const themeButtonRef = useRef<HTMLLabelElement>(null);
    // `false` (light) until the config loads — a defined state instead of a flicker.
    const isDark = cfg ?? false;

    /**
     * Persists the theme, then plays the reveal — the animation only runs after
     * the store write succeeds, so a failed write leaves the document theme
     * unchanged. Errors are logged, not surfaced. Uses `getState()` because this
     * runs in an event handler, where subscribing would re-render on every
     * unrelated config change.
     */
    function syncTheme(dark: boolean): void {
        const store = useConfigStore.getState();
        log.debug("Persisting the theme:", dark ? "dark" : "light");

        store
            .update({ is_dark: dark })
            .then(() => {
                log.debug("Theme persisted:", dark ? "dark" : "light");

                // The save is done; a missing View Transitions API must not be
                // reported as a failed save.
                try {
                    switchTheme(themeButtonRef.current, dark);
                } catch (e) {
                    log.error("Failed to start the theme switch animation:", e);
                }
            })
            .catch((e) => {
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

    // One-shot: apply the persisted theme once the config has loaded. The ref
    // guard is what makes it one-shot — `cfg` changes again on every user toggle,
    // and from here on `syncTheme` owns the document theme.
    const didInitTheme = useRef(false);
    useEffect(() => {
        if (cfg === null || cfg === void 0 || didInitTheme.current) return;
        didInitTheme.current = true;

        log.debug("Applying the persisted theme:", isDark ? "dark" : "light");
        document.documentElement.dataset.theme = isDark ? "dark" : "light";
    }, [cfg, isDark]);

    /**
     * Opens the settings dialog and awaits the user's decision.
     *
     * Uses the {@link dialog} facade rather than the hook — this is an event
     * handler, so there is nothing to subscribe to. The `<boolean>` type argument
     * is a cast, not a guarantee: dismissal (ESC / mask) closes with no
     * argument and `AveSettings.close` itself takes none, so `ok` is
     * `undefined` at runtime while typed `boolean`.
     */
    async function openSettings() {
        log.debug("Opening the settings dialog.");

        try {
            const ok = await dialog.showModal<boolean>({
                // A DialogRender (not a ReactNode) so `close` can be handed to
                // AveSettings, which commits its result through it.
                content: ({ close }) => <AveSettings close={close} />,
            });

            log.debug("Settings dialog closed with result:", ok);

            // TODO: placeholder, behaviour to be decided. `ok` may be `undefined`
            // (dismissed), which is not the same as "user chose false".
            if (ok) void 0;
        } catch (e) {
            log.error("Failed to open the settings dialog:", e);
        }
    }

    return (
        <aside className={"ave-sidebar"}>
            <header className={"ave-title"}>
                <img className={"ave-title__logo"} src={LOGO} alt="LOGO" draggable={false} />
                <h2 className={"ave-title__text"}>
                    <AveText tKey={"ave.app.brand.name"} canSelect={false} />
                </h2>
            </header>
            <AveExplorer />
            <AveDivider />
            <footer className={"ave-sidebar__footer"}>
                <AveIcon className={"version-icon"} name={"version"} size={"small"} />
                <AveText className={"ave-version"} tKey={version} noTranslate={true} />
                <div className={"__flex--blank"}></div>
                <AveTooltip
                    tip={
                        <AveText
                            tKey={
                                isDark ? "ave.sidebar.theme.to-light" : "ave.sidebar.theme.to-dark"
                            }
                        />
                    }
                >
                    <AveIconToggleButton
                        size={"small"}
                        icon={<AveIcon name={"moon"} size={"small"} />}
                        activeIcon={<AveIcon name={"sun"} size={"small"} />}
                        isActive={isDark}
                        onChecked={syncTheme}
                        ref={themeButtonRef}
                    />
                </AveTooltip>
                <AveTooltip tip={<AveText tKey={"ave.sidebar.settings"} />}>
                    <AveButton
                        className={"ave-button__settings"}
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
