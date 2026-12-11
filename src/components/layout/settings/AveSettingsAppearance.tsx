import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import AveText from "@ui/text/AveText.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveSettingsResetPanel from "@layout/settings/AveSettingsResetPanel.tsx";
import AveSegmented from "@ui/segmented/AveSegmented.tsx";
import AveColorPicker from "@ui/color-picker/AveColorPicker.tsx";
import AveNumberInput from "@ui/input/AveNumberInput.tsx";
import AveSlider from "@ui/slider/AveSlider.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveAsyncActionButton, {
    AVE_ASYNC_CONTENT_MS,
    AVE_ASYNC_SHAKE_MS,
    type AveAsyncActionState,
} from "@ui/button/AveAsyncActionButton.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { useDebounceFn } from "@/hooks/useDebounceFn.ts";
import { applyTheme, resolveTheme } from "@/features/theme/theme.ts";
import {
    applyColorOverrides,
    colorModeOf,
    DEFAULT_BACKGROUND_BLUR,
    findSettingsColor,
    previewColor,
    resolveColorValue,
    SETTINGS_COLORS,
    type ColorMode,
    type SettingsColor,
} from "@/features/theme/colors.ts";
import {
    BACKGROUND_IMAGE_EXTENSIONS,
    dragBackgroundPoint,
    previewCropFor,
    previewFrameFor,
    useBackgroundImageUrl,
    useViewportSize,
    type BackgroundPoint,
    type PreviewFrame,
} from "@/features/theme/background.ts";
import {
    clearColorOverride,
    saveColorOverride,
    saveConfig,
} from "@/features/settings/configSettings.ts";
import { backgroundApi } from "@/api/background.ts";
import { log } from "@/log/log.ts";

/**
 * How long picker input is coalesced before the override is persisted.
 *
 * Dragging inside the picker reports a value per pointer frame; writing each one
 * would queue dozens of configuration saves for a single gesture. The preview is
 * painted immediately, so the delay is invisible.
 */
const COLOR_SAVE_DEBOUNCE_MS = 200;

/** Opacity of the background picture, in percent. */
const DEFAULT_BACKGROUND_OPACITY = 100;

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

/** Statuses the background-image action button can show. */
type BackgroundImageStatus =
    | "upload"
    | "uploading"
    | "uploaded"
    | "upload-failed"
    | "remove"
    | "removing"
    | "removed"
    | "remove-failed";

/**
 * Copy, icon and accent of every background-image status.
 *
 * The two idle states double as the entry point: `upload` when no picture is
 * configured, `remove` once one is (the "待删除" state of the flow).
 */
const BACKGROUND_IMAGE_STATES: Record<BackgroundImageStatus, AveAsyncActionState> = {
    upload: {
        icon: "upload",
        textKey: "ave.settings.appearance.background.image.upload",
    },
    uploading: {
        icon: "loading",
        textKey: "ave.settings.appearance.background.image.uploading",
        spinning: true,
    },
    uploaded: {
        icon: "success-line",
        textKey: "ave.settings.appearance.background.image.uploaded",
        tone: "success",
        animation: "grow",
    },
    "upload-failed": {
        icon: "failure-line",
        textKey: "ave.settings.appearance.background.image.upload-failed",
        tone: "error",
        animation: "shake",
    },
    remove: {
        icon: "clear",
        textKey: "ave.settings.appearance.background.image.remove",
        tone: "error",
    },
    removing: {
        icon: "loading",
        textKey: "ave.settings.appearance.background.image.removing",
        tone: "error",
        spinning: true,
    },
    removed: {
        icon: "success-line",
        textKey: "ave.settings.appearance.background.image.removed",
        tone: "success",
        animation: "grow",
    },
    "remove-failed": {
        icon: "failure-line",
        textKey: "ave.settings.appearance.background.image.remove-failed",
        tone: "error",
        animation: "shake",
    },
};

/** Statuses during which the button must ignore clicks. */
function isBackgroundBusy(status: BackgroundImageStatus): boolean {
    return (
        status === "uploading" ||
        status === "removing" ||
        status === "uploaded" ||
        status === "removed"
    );
}

/** Resolves after `ms`; keeps the state machine readable. */
function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * How long a settled status ("Uploaded", "Remove failed", …) stays on screen
 * before the flow moves on, so the outcome is readable without freezing the row.
 */
const AVE_ASYNC_HOLD_MS = 1000;

/**
 * Lets a too-fast action stay visible for `ms` from `startedAt`.
 *
 * The loading status is useful even when the copy takes 30 ms: without the floor
 * the button would flash the spinner and land on "Uploaded" before the user
 * could read either.
 */
async function holdAtLeast(startedAt: number, ms: number): Promise<void> {
    const remaining = ms - (performance.now() - startedAt);
    if (remaining > 0) await sleep(remaining);
}

/**
 * Upload/remove control of the background image.
 *
 * State machine:
 * `upload -> uploading -> uploaded -> remove` on success,
 * `upload -> uploading -> upload-failed -> upload` on failure,
 * `remove -> removing -> removed -> upload` on success,
 * `remove -> removing -> remove-failed -> remove` on failure.
 *
 * The success status holds for {@link AVE_ASYNC_HOLD_MS} (after the grow
 * animation); the failure status holds the shake plus the same beat
 * ({@link AVE_ASYNC_SHAKE_MS} + {@link AVE_ASYNC_HOLD_MS}).
 */
function BackgroundImageAction() {
    const config = useConfigStore((state) => state.config);
    const image = config?.background_image ?? "";
    const hasImage = image !== "";

    const [status, setStatus] = useState<BackgroundImageStatus>(hasImage ? "remove" : "upload");

    /**
     * Latest idle status, readable from the async flow without stale closures.
     * "Idle" means the picture is either present or absent — not mid-transition.
     */
    const idleStatus: BackgroundImageStatus = hasImage ? "remove" : "upload";

    // A reset (or a hand-edited config) changes the picture behind our back;
    // snap to the matching idle status, but never interrupt a running flow.
    useEffect(() => {
        setStatus((current) => (isBackgroundBusy(current) ? current : idleStatus));
    }, [idleStatus]);

    /** Saves the stored file name and reports whether it stuck. */
    async function adoptImage(file: string): Promise<boolean> {
        return saveConfig({
            background_image: file,
            background_image_x: 50,
            background_image_y: 50,
            // Re-uploading the same format rewrites the same file name; the stamp
            // is the only signal that makes the webview drop its cached pixels.
            background_image_stamp: Date.now(),
        });
    }

    async function upload(source: string): Promise<void> {
        setStatus("uploading");
        const startedAt = performance.now();

        try {
            const file = await backgroundApi.import(source);
            await holdAtLeast(startedAt, AVE_ASYNC_CONTENT_MS);

            if (!(await adoptImage(file)))
                throw new Error("failed to persist the background image");

            setStatus("uploaded");
            await sleep(AVE_ASYNC_HOLD_MS);
            setStatus("remove");
        } catch (error) {
            log.error("Failed to import the background image:", error);
            await holdAtLeast(startedAt, AVE_ASYNC_CONTENT_MS);

            setStatus("upload-failed");
            await sleep(AVE_ASYNC_SHAKE_MS + AVE_ASYNC_HOLD_MS);
            setStatus(hasImage ? "remove" : "upload");
        }
    }

    async function removeImage(): Promise<void> {
        setStatus("removing");
        const startedAt = performance.now();

        try {
            // Clearing the config is what the UI observes; the file sweep is
            // best-effort afterwards so a locked file cannot keep the picture
            // referenced by a config that already forgot it.
            if (!(await saveConfig({ background_image: "", background_image_stamp: 0 }))) {
                throw new Error("failed to clear the background image");
            }

            await holdAtLeast(startedAt, AVE_ASYNC_CONTENT_MS);
            void backgroundApi.remove(image).catch((error) => {
                log.error("Failed to delete the background image file:", error);
            });

            setStatus("removed");
            await sleep(AVE_ASYNC_HOLD_MS);
            setStatus("upload");
        } catch (error) {
            log.error("Failed to remove the background image:", error);
            await holdAtLeast(startedAt, AVE_ASYNC_CONTENT_MS);

            setStatus("remove-failed");
            await sleep(AVE_ASYNC_SHAKE_MS + AVE_ASYNC_HOLD_MS);
            setStatus("remove");
        }
    }

    async function pickImage(): Promise<void> {
        try {
            const selected = await open({
                multiple: false,
                directory: false,
                filters: [
                    {
                        name: "Images",
                        extensions: [...BACKGROUND_IMAGE_EXTENSIONS],
                    },
                ],
            });

            // `null` is the user cancelling: no status change, no error.
            if (selected === null) return;

            const source = Array.isArray(selected) ? selected[0] : selected;
            if (source === undefined || source === "") return;

            await upload(source);
        } catch (error) {
            log.error("Failed to open the background image picker:", error);
        }
    }

    return (
        <AveAsyncActionButton
            status={status}
            states={BACKGROUND_IMAGE_STATES}
            disabled={isBackgroundBusy(status)}
            onClick={() => void (hasImage ? removeImage() : pickImage())}
        />
    );
}

/**
 * Crop preview of the background image.
 *
 * The whole picture is visible: the stage is the picture scaled into a fixed
 * budget, and the window-ratio frame on top of it is what the page keeps, with
 * the overflow outside the frame dimmed by the mask. Dragging moves that frame —
 * not the picture — and the new focus point is persisted on release, while the
 * drag itself only moves a local draft.
 */
function BackgroundImagePreview({ url }: { url: string }) {
    const config = useConfigStore((state) => state.config);
    const viewport = useViewportSize();
    const frame = previewFrameFor(viewport);

    /** Intrinsic size of the picture; `0` until the image loads. */
    const [natural, setNatural] = useState<PreviewFrame>({ width: 0, height: 0 });

    const stored: BackgroundPoint = {
        x: config?.background_image_x ?? 50,
        y: config?.background_image_y ?? 50,
    };

    /** Position shown while dragging; `null` means "use the stored one". */
    const [draft, setDraft] = useState<BackgroundPoint | null>(null);
    const point = draft ?? stored;

    // Before the picture decodes there is no crop to show; the plain frame
    // fills the box and the next `onLoad` replaces it with the masked stage.
    const crop = previewCropFor(natural, frame.width / frame.height, point);

    const dragRef = useRef<{ origin: BackgroundPoint; x: number; y: number } | null>(null);
    const draftRef = useRef<BackgroundPoint | null>(null);

    function beginDrag(event: React.PointerEvent<HTMLDivElement>): void {
        if (event.button !== 0) return;

        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { origin: stored, x: event.clientX, y: event.clientY };
        draftRef.current = null;
    }

    function moveDrag(event: React.PointerEvent<HTMLDivElement>): void {
        const drag = dragRef.current;
        if (drag === null) return;

        const next =
            crop === null
                ? drag.origin
                : dragBackgroundPoint(
                      drag.origin,
                      event.clientX - drag.x,
                      event.clientY - drag.y,
                      { width: crop.frame.width, height: crop.frame.height },
                      crop.stage,
                  );

        draftRef.current = next;
        setDraft(next);
    }

    function endDrag(): void {
        if (dragRef.current === null) return;
        dragRef.current = null;

        const next = draftRef.current;
        draftRef.current = null;
        if (next === null) return;

        // Dropping the draft on settle is safe in both outcomes: a successful
        // save makes `stored` equal to it, a failed one must fall back.
        void saveConfig({
            background_image_x: next.x,
            background_image_y: next.y,
        }).finally(() => setDraft(null));
    }

    function cancelDrag(): void {
        dragRef.current = null;
        draftRef.current = null;
        setDraft(null);
    }

    return (
        <div
            className={"appearance__background-preview"}
            style={{
                width: `${crop === null ? frame.width : crop.stage.width}px`,
                height: `${crop === null ? frame.height : crop.stage.height}px`,
            }}
            onPointerDown={beginDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={cancelDrag}
        >
            <img
                className={"appearance__background-image"}
                src={url}
                alt={""}
                draggable={false}
                onLoad={(event) =>
                    setNatural({
                        width: event.currentTarget.naturalWidth,
                        height: event.currentTarget.naturalHeight,
                    })
                }
            />
            {crop === null ? null : (
                <div
                    className={"appearance__background-frame"}
                    style={{
                        left: `${crop.frame.x}px`,
                        top: `${crop.frame.y}px`,
                        width: `${crop.frame.width}px`,
                        height: `${crop.frame.height}px`,
                    }}
                />
            )}
        </div>
    );
}

/**
 * Opacity control of the background picture.
 *
 * The slider reports a value on every pointer frame, so writes are coalesced
 * like the colour pickers; the store update repaints `.ave-app::before`
 * immediately, and a failed save falls back to the stored value. A value still
 * pending when the dialog closes is flushed on unmount.
 */
function BackgroundImageOpacity() {
    const config = useConfigStore((state) => state.config);
    const stored = config?.background_opacity ?? DEFAULT_BACKGROUND_OPACITY;
    const [draft, setDraft] = useState<number | null>(null);
    const pending = useRef<number | null>(null);

    const { run, flush } = useDebounceFn(
        () => {
            const value = pending.current;
            if (value === null) return;

            pending.current = null;
            void saveConfig({ background_opacity: value }).then((saved) => {
                if (!saved) setDraft(null);
            });
        },
        { wait: COLOR_SAVE_DEBOUNCE_MS },
    );

    useEffect(() => flush, [flush]);

    // The stored value caught up with the draft: show the stored one again.
    useEffect(() => {
        if (draft !== null && draft === stored) setDraft(null);
    }, [draft, stored]);

    function changeOpacity(value: number): void {
        setDraft(value);
        pending.current = value;
        run();
    }

    return (
        <AveSlider min={0} max={100} step={1} value={draft ?? stored} onChange={changeOpacity} />
    );
}

/**
 * Preview of the interface text colours.
 *
 * The primary colour is the editable seed; the other rows follow the same
 * `color-mix` ratios the stylesheet derives the real tokens with, so a single
 * inline variable keeps the whole hierarchy in sync and both modes stay
 * accurate without duplicating palette values here.
 */
function FontColorPreview({ mode, color }: { mode: ColorMode; color: string }) {
    return (
        <div
            className={"appearance__font-preview"}
            data-mode={mode}
            style={{ "--preview-text-primary": color } as CSSProperties}
        >
            <p className={"appearance__font-line appearance__font-line--primary"}>
                <AveText tKey={"ave.settings.appearance.font.preview.primary"} canSelect={false} />
            </p>
            <p className={"appearance__font-line appearance__font-line--secondary"}>
                <AveText
                    tKey={"ave.settings.appearance.font.preview.secondary"}
                    canSelect={false}
                />
            </p>
            <p className={"appearance__font-line appearance__font-line--placeholder"}>
                <AveText
                    tKey={"ave.settings.appearance.font.preview.placeholder"}
                    canSelect={false}
                />
            </p>
            <p className={"appearance__font-line appearance__font-line--disabled"}>
                <AveText tKey={"ave.settings.appearance.font.preview.disabled"} canSelect={false} />
            </p>
        </div>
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

    /** Asset URL of the configured picture; `null` when none is set or resolvable. */
    const backgroundUrl = useBackgroundImageUrl();
    const hasBackgroundImage = (config?.background_image ?? "") !== "";

    /** The text colour row is listed in its own panel, not with the accents. */
    const textColor = findSettingsColor("text");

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
                    heading={<AveText tKey={"ave.settings.appearance.background.image"} />}
                    subheading={
                        <AveText tKey={"ave.settings.appearance.background.image.description"} />
                    }
                    control={<BackgroundImageAction />}
                    expanded={hasBackgroundImage && backgroundUrl !== null}
                >
                    {backgroundUrl === null ? null : <BackgroundImagePreview url={backgroundUrl} />}
                </AveSettingsOption>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.appearance.background.image.opacity"} />}
                    subheading={
                        <AveText
                            tKey={"ave.settings.appearance.background.image.opacity.description"}
                        />
                    }
                    control={<BackgroundImageOpacity />}
                />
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
            {textColor === undefined ? null : (
                <AveSettingsPanel heading={<AveText tKey={"ave.settings.appearance.font"} />}>
                    <AveSettingsOption
                        heading={<AveText tKey={textColor.labelKey} />}
                        subheading={<AveText tKey={textColor.descriptionKey} />}
                        control={
                            <ColorOverrideControl
                                color={textColor}
                                mode={colorMode}
                                onPreview={setColorDraft}
                            />
                        }
                        expanded={true}
                    >
                        <FontColorPreview
                            mode={colorMode}
                            color={
                                colorDrafts[textColor.id] ??
                                resolveColorValue(config, textColor.id, colorMode)
                            }
                        />
                    </AveSettingsOption>
                </AveSettingsPanel>
            )}
            <AveSettingsResetPanel
                section={"appearance"}
                descriptionKey={"ave.settings.appearance.reset.current-description"}
            />
        </div>
    );
}

export default AveSettingsAppearance;
