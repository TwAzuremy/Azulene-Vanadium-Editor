import "./ave-settings-tab-bar.scss";
import React, { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import { combinedClassName } from "@lib/dom/className.ts";

/**
 * One tab of {@link AveSettingsTabBar}. Presentation only: the bar renders
 * {@link icon} and {@link labelKey} and reports the click with {@link id}.
 *
 * What an `id` stands for — and which component it shows — is the caller's
 * business, so the same descriptor also carries the panel in
 * `AveSettingsTabPanel`.
 */
export type AveSettingsTab<TId extends string = string> = {
    /** Stable key of the tab; matched against `activeId` and fed back through `onSelect`. */
    id: TId;

    /** Icon name resolved by `<AveIcon />` (a file name under `src/assets/icons`). */
    icon: string;

    /** i18next key of the label, used for both the tooltip and the accessible name. */
    labelKey: string;
};

/**
 * Props of {@link AveSettingsTabBar}. Native `<div>` attributes are forwarded to
 * the root element; `className` is **merged** with `ave-settings-tab-bar` rather
 * than replacing it, and attributes passed here win over the built-in `role` /
 * `aria-*` values.
 *
 * The native `onSelect` (text selection) is removed: the name here means the tab
 * being selected, and silently mixing the two would make a stray DOM event look
 * like a tab id.
 */
export type AveSettingsTabBarProps<TId extends string = string> = {
    /** Tabs in display order; the bar keeps no order of its own. */
    tabs: readonly AveSettingsTab<TId>[];

    /**
     * `id` of the tab to mark active. An id that matches no tab simply leaves
     * every tab inactive — the bar does not validate it against {@link tabs}.
     */
    activeId: TId;

    /** Called with the clicked tab's id; re-selecting the active tab fires as well. */
    onSelect: (id: TId) => void;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "onSelect">;

/**
 * Generic, data-driven tab bar: draws one icon button per supplied tab and
 * `data-active`s the one matching `activeId`. It owns no state and knows
 * nothing about settings sections.
 *
 * The active state is a `data-active` attribute rather than a class: `"false"`
 * is a truthy string under CSS attribute selectors, so it is written for both
 * states and never compared as a boolean.
 *
 * Tab semantics: the root is a `tablist` and every button a `tab`. The tooltip
 * wrappers are `presentation`, so the buttons do not end up nested in a generic
 * `<div>`, which would otherwise break the tablist structure for assistive
 * tech. The panels stay the caller's responsibility.
 *
 * The tooltip label and the `aria-label` both come from `labelKey`, since an
 * icon-only button has no other accessible name.
 */
function AveSettingsTabBar<TId extends string>({
    tabs,
    activeId,
    onSelect,
    className,
    ...props
}: AveSettingsTabBarProps<TId>) {
    const { t } = useTranslation();

    const barRef = useRef<HTMLDivElement | null>(null);
    const sliderRef = useRef<HTMLSpanElement | null>(null);

    // The pill is measured from the active button rather than computed from an
    // index: its width follows the icon button, which follows the density and the
    // font. Measured placement means the motion never depends on those numbers.
    useLayoutEffect(() => {
        const bar = barRef.current;
        const slider = sliderRef.current;
        if (bar === null || slider === null) return;

        const place = (): void => {
            const active = bar.querySelector<HTMLElement>(
                '.ave-settings-tab-bar__tab[data-active="true"]',
            );

            if (active === null) {
                slider.style.opacity = "0";
                return;
            }

            const barRect = bar.getBoundingClientRect();
            const activeRect = active.getBoundingClientRect();

            slider.style.width = `${activeRect.width}px`;
            slider.style.height = `${activeRect.height}px`;
            slider.style.translate = `${activeRect.left - barRect.left}px ${
                activeRect.top - barRect.top
            }px`;
            slider.style.opacity = "1";
        };

        place();

        // The bar is fixed-size, but a translated label or a density change can
        // move the active button under it; re-place instead of leaving a stale pill.
        const observer = new ResizeObserver(place);
        observer.observe(bar);

        return () => observer.disconnect();
    }, [activeId, tabs]);

    return (
        <div
            ref={barRef}
            className={combinedClassName("ave-settings-tab-bar", className)}
            role={"tablist"}
            aria-orientation={"horizontal"}
            {...props}
        >
            <span className={"ave-settings-tab-bar__slider"} ref={sliderRef} aria-hidden={"true"} />
            {tabs.map((tab) => (
                <AveTooltip
                    key={tab.id}
                    role={"presentation"}
                    tip={<AveText tKey={tab.labelKey} />}
                    placement={"bottom"}
                >
                    <AveButton
                        className={"ave-settings-tab-bar__tab"}
                        icon={<AveIcon name={tab.icon} />}
                        data-active={String(tab.id === activeId)}
                        role={"tab"}
                        aria-selected={tab.id === activeId}
                        aria-label={t(tab.labelKey)}
                        onClick={() => onSelect(tab.id)}
                    />
                </AveTooltip>
            ))}
        </div>
    );
}

export default AveSettingsTabBar;
