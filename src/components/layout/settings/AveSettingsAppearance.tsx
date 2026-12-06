import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import AveText from "@ui/text/AveText.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveSettingsResetPanel from "@layout/settings/AveSettingsResetPanel.tsx";
import AveSegmented from "@ui/segmented/AveSegmented.tsx";
import AveColorPicker from "@ui/color-picker/AveColorPicker.tsx";
import AveNumberInput from "@ui/input/AveNumberInput.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { applyTheme, resolveTheme } from "@/features/theme/theme.ts";
import {
    applyColorOverrides,
    colorModeOf,
    DEFAULT_BACKGROUND_BLUR,
    previewColor,
    resolveColorValue,
    SETTINGS_COLORS,
    type ColorMode,
    type SettingsColor,
} from "@/features/theme/colors.ts";
import {
    clearColorOverride,
    saveColorOverride,
    saveConfig,
} from "@/features/settings/configSettings.ts";

/**
 * How long picker input is coalesced before the override is persisted.
 *
 * Dragging inside the picker reports a value per pointer frame; writing each one
 * would queue dozens of configuration saves for a single gesture. The preview is
 * painted immediately, so the delay is invisible.
 */
const COLOR_SAVE_DEBOUNCE_MS = 200;

/**
 * Picker and reset button of one colour row.
 *
 * Rendered as the `control` of an {@link AveSettingsOption} rather than as a
 * sibling: `AveSettingsPanel` only accepts option elements as direct children,
 * so the interactive part is pulled into its own component instead of wrapping
 * the option.
 *
 * The control owns the debounce and the draft so the two modes cannot interfere:
 * switching the edited mode remounts the controls through their `key`, which
 * flushes a pending write into the mode it was made in.
 *
 * `onPreview` reports the value being dragged (and `null` once the draft is
 * dropped) so the panel can paint the row's preview with the edited mode's
 * colour even when the page itself is using the other mode.
 */
function ColorOverrideControl({
    color,
    mode,
    onPreview,
}: {
    color: SettingsColor;
    mode: ColorMode;
    onPreview: (id: string, value: string | null) => void;
}) {
    const { t } = useTranslation();
    const config = useConfigStore((state) => state.config);
    const stored = resolveColorValue(config, color.id, mode);

    /** The mode the page is painting right now; only that one may be previewed. */
    const activeMode = colorModeOf(resolveTheme(config));

    /** Text shown while the user drags; `null` means "show the stored value". */
    const [draft, setDraft] = useState<string | null>(null);

    /** The newest value that has not been written yet, if any. */
    const pendingRef = useRef<{ mode: ColorMode; value: string } | null>(null);
    const timerRef = useRef<number | null>(null);
    const savingRef = useRef(false);

    const flush = useCallback((): void => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }

        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending === null) return;

        savingRef.current = true;
        void saveColorOverride(color.id, pending.mode, pending.value)
            .then((saved) => {
                if (saved) return;

                // The write was rejected: drop the draft so the picker falls
                // back to the stored value, and repaint it over the preview.
                setDraft(null);
                onPreview(color.id, null);
                applyColorOverrides(useConfigStore.getState().config);
            })
            .finally(() => {
                savingRef.current = false;
            });
    }, [color.id, onPreview]);

    // A pending drag must not be lost when the panel unmounts (tab switch, or the
    // mode change that remounts this row).
    useEffect(() => () => flush(), [flush]);

    // A value changed elsewhere (reset, a hand-edited config) wins over a draft
    // that is no longer being edited. While a save is in flight the store still
    // holds the previous value, so the guard keeps the picker from flickering.
    useEffect(() => {
        if (savingRef.current || pendingRef.current !== null) return;
        if (draft !== null && draft !== stored) {
            setDraft(null);
            onPreview(color.id, null);
        }
    }, [color.id, draft, stored, onPreview]);

    function changeColor(value: string): void {
        setDraft(value);
        onPreview(color.id, value);
        // Editing the mode the page is not showing must not repaint the page:
        // the override is stored for when that mode becomes active instead.
        if (mode === activeMode) previewColor(color.id, value);
        pendingRef.current = { mode, value };

        if (timerRef.current !== null) return;
        timerRef.current = window.setTimeout(flush, COLOR_SAVE_DEBOUNCE_MS);
    }

    function resetColor(): void {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }

        pendingRef.current = null;
        setDraft(null);
        onPreview(color.id, null);
        void clearColorOverride(color.id, mode).then((saved) => {
            if (!saved) applyColorOverrides(useConfigStore.getState().config);
        });
    }

    return (
        <>
            <AveColorPicker
                value={draft ?? stored}
                allowAlpha={color.allowAlpha}
                onChange={changeColor}
            />
            <AveButton
                className={"reset-button"}
                icon={<AveIcon name={"reset"} size={"small"} />}
                variant={"primary"}
                aria-label={t("ave.settings.appearance.colors.reset")}
                onClick={resetColor}
            />
        </>
    );
}

/**
 * The "Appearance" settings tab.
 *
 * Three theme modes are offered on top of two stored flags: `follow_system_theme`
 * wins when on, otherwise `is_dark` remembers the last explicit choice. Keeping
 * the boolean pair instead of a new enum means an existing `config.json` stays
 * valid and the sidebar toggle keeps working unchanged.
 *
 * Colours are stored once per mode (`AppConfig.colors`), so the light and dark
 * palettes can be tuned independently. The picker starts on the mode the page
 * currently uses and follows the page whenever the theme changes.
 */
function AveSettingsAppearance() {
    const config = useConfigStore((state) => state.config);

    const mode =
        config?.follow_system_theme === true ? "auto" : config?.is_dark === true ? "dark" : "light";

    async function changeMode(value: string): Promise<void> {
        if (value === mode) return;

        if (value === "auto") {
            if (!(await saveConfig({ follow_system_theme: true }))) return;
            const saved = useConfigStore.getState().config;
            applyTheme(resolveTheme(saved));
            applyColorOverrides(saved);
            return;
        }

        if (value !== "light" && value !== "dark") return;

        const dark = value === "dark";
        if (!(await saveConfig({ follow_system_theme: false, is_dark: dark }))) return;
        applyTheme(dark);
        applyColorOverrides(useConfigStore.getState().config);
    }

    /** Mode the colour rows edit; it follows the page until a theme change. */
    const resolvedMode = colorModeOf(resolveTheme(config));
    const [colorMode, setColorMode] = useState<ColorMode>(resolvedMode);

    useEffect(() => setColorMode(resolvedMode), [resolvedMode]);

    /** Values being dragged, by colour id, painted on the preview immediately. */
    const [colorDrafts, setColorDrafts] = useState<Record<string, string>>({});

    const setColorDraft = useCallback((id: string, value: string | null): void => {
        setColorDrafts((previous) => {
            if (value === null) {
                if (!(id in previous)) return previous;

                const next = { ...previous };
                delete next[id];
                return next;
            }

            return { ...previous, [id]: value };
        });
    }, []);

    function changeColorMode(value: string): void {
        if ((value !== "light" && value !== "dark") || value === colorMode) return;
        // The rows are keyed by mode: unmounting them flushes a pending write
        // into the mode it was made in before the drafts are dropped.
        setColorDrafts({});
        setColorMode(value);
    }

    function renderColorRows(rows: readonly SettingsColor[]) {
        return rows.map((color) => (
            <AveSettingsOption
                key={`${color.id}-${colorMode}`}
                heading={<AveText tKey={color.labelKey} />}
                subheading={<AveText tKey={color.descriptionKey} />}
                control={
                    <ColorOverrideControl
                        color={color}
                        mode={colorMode}
                        onPreview={setColorDraft}
                    />
                }
                expanded={color.preview}
            >
                {color.preview ? (
                    // The preview always shows the edited mode, even when the
                    // page itself uses the other one: `data-mode` picks the
                    // surface and the accent is fed in as a variable.
                    <div
                        className={"appearance__preview"}
                        data-mode={colorMode}
                        style={
                            {
                                "--preview-brand":
                                    colorDrafts[color.id] ??
                                    resolveColorValue(config, color.id, colorMode),
                            } as CSSProperties
                        }
                    >
                        <p className={"accent-color"}>
                            Azulene <strong>Vanadium</strong>
                        </p>
                    </div>
                ) : null}
            </AveSettingsOption>
        ));
    }

    return (
        <div className={"ave-settings__appearance"}>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.appearance.theme"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.appearance.theme.mode"} />}
                    subheading={<AveText tKey={"ave.settings.appearance.theme.mode.description"} />}
                    control={
                        <AveSegmented value={mode} onChange={changeMode}>
                            <AveSegmented.item value={"light"}>
                                <AveText tKey={"ave.settings.appearance.theme.light"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"dark"}>
                                <AveText tKey={"ave.settings.appearance.theme.dark"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"auto"}>
                                <AveText tKey={"ave.settings.appearance.theme.system"} />
                            </AveSegmented.item>
                        </AveSegmented>
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.appearance.colors"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.appearance.colors.mode"} />}
                    subheading={
                        <AveText tKey={"ave.settings.appearance.colors.mode.description"} />
                    }
                    control={
                        <AveSegmented value={colorMode} onChange={changeColorMode}>
                            <AveSegmented.item value={"light"}>
                                <AveText tKey={"ave.settings.appearance.colors.light"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"dark"}>
                                <AveText tKey={"ave.settings.appearance.colors.dark"} />
                            </AveSegmented.item>
                        </AveSegmented>
                    }
                />
                {renderColorRows(SETTINGS_COLORS.filter((color) => color.group === "colors"))}
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.appearance.background"} />}>
                {renderColorRows(SETTINGS_COLORS.filter((color) => color.group === "background"))}
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.appearance.background.blur"} />}
                    subheading={
                        <AveText tKey={"ave.settings.appearance.background.blur.description"} />
                    }
                    control={
                        <AveNumberInput
                            value={config?.background_blur ?? DEFAULT_BACKGROUND_BLUR}
                            min={0}
                            max={32}
                            onChange={(value) => void saveConfig({ background_blur: value })}
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsResetPanel
                section={"appearance"}
                descriptionKey={"ave.settings.appearance.reset.current-description"}
            />
        </div>
    );
}

export default AveSettingsAppearance;
