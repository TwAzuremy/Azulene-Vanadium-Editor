import { convertFileSrc } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { useEffect, useState, type CSSProperties } from "react";
import { useDebounceFn } from "@/hooks/useDebounceFn.ts";
import { log } from "@/log/log.ts";
import { useConfigStore } from "@/stores/config.ts";

/** Extensions offered by the image picker; keep in sync with the Rust whitelist. */
export const BACKGROUND_IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "bmp"] as const;

/** Smallest preview frame accepted by the appearance panel. */
export const PREVIEW_MIN_WIDTH = 256;
export const PREVIEW_MIN_HEIGHT = 196;

/**
 * Budget the whole picture is scaled into, so the panel keeps a stable height
 * regardless of the source resolution.
 */
export const PREVIEW_MAX_WIDTH = 420;
export const PREVIEW_MAX_HEIGHT = 260;

/** A screen ratio frozen for the preview box. */
export type PreviewFrame = {
    width: number;
    height: number;
};

/** A stored focus point of the background image, in percent. */
export type BackgroundPoint = {
    x: number;
    y: number;
};

/**
 * Resolves the configured background image to an asset URL.
 *
 * The image lives next to `config.json` in the user layer; only its file name is
 * stored. `convertFileSrc` turns the absolute path into the `asset:` URL the
 * webview is allowed to load (the asset protocol is scoped to `$APPDATA` in
 * `tauri.conf.json`). Resolution is asynchronous, so the first paint of a
 * restored image happens one tick after the config arrives.
 *
 * Returns `null` while there is no image, while the path is being resolved, or
 * when resolution fails (a hand-deleted file must not break the UI).
 */
export function useBackgroundImageUrl(): string | null {
    const file = useConfigStore((state) => state.config?.background_image ?? "");
    const stamp = useConfigStore((state) => state.config?.background_image_stamp ?? 0);
    const [url, setUrl] = useState<string | null>(null);

    useEffect(() => {
        if (file === "") {
            setUrl(null);
            return;
        }

        let cancelled = false;

        void (async () => {
            try {
                const path = await join(await appDataDir(), file);
                // The file name is stable across uploads (`background.<ext>`), so
                // the stamp is what forces the webview to fetch the new bytes.
                if (!cancelled) setUrl(`${convertFileSrc(path)}?v=${stamp}`);
            } catch (error) {
                log.error("Failed to resolve the background image:", error);
                if (!cancelled) setUrl(null);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [file, stamp]);

    return url;
}

/**
 * Viewport size in CSS pixels, updated on resize after `wait` ms of quiet.
 *
 * The preview box mirrors the window ratio; resizing a maximised window fires a
 * burst of events, so the resize is coalesced instead of recomputing the frame
 * (and re-laying out the image) per event.
 */
export function useViewportSize(wait = 150): PreviewFrame {
    const [size, setSize] = useState<PreviewFrame>(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
    }));

    const { run, cancel } = useDebounceFn(
        () => setSize({ width: window.innerWidth, height: window.innerHeight }),
        { wait },
    );

    useEffect(() => {
        const onResize = (): void => run();
        window.addEventListener("resize", onResize);

        return () => {
            window.removeEventListener("resize", onResize);
            cancel();
        };
    }, [run, cancel]);

    return size;
}

/**
 * The preview frame for a given viewport, clamped to the minimum size.
 *
 * The window ratio is kept, then the shortest side is raised to the minimum:
 * a wide window yields a wide frame (at least 256 px), a tall one a tall frame
 * (at least 196 px). Both minimums can hold at once because the larger ratio
 * drives the other side.
 */
export function previewFrameFor(viewport: PreviewFrame): PreviewFrame {
    const safeHeight = Math.max(viewport.height, 1);
    const ratio = viewport.width / safeHeight;

    // A zero-width window (minimised, or a first paint before layout) has no
    // ratio to mirror; fall back to the minimum box instead of dividing by zero.
    if (!Number.isFinite(ratio) || ratio <= 0) {
        return { width: PREVIEW_MIN_WIDTH, height: PREVIEW_MIN_HEIGHT };
    }

    const width = Math.max(PREVIEW_MIN_WIDTH, PREVIEW_MIN_HEIGHT * ratio);

    return { width, height: width / ratio };
}

/** Rounds `value` into the `0..100` percentage range used by the config. */
export function clampPercent(value: number): number {
    if (!Number.isFinite(value)) return 50;
    return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * Layout of the crop preview: the whole picture, plus the window-shaped frame
 * that marks what the page keeps.
 *
 * The stage is the picture scaled into a budget of at most
 * {@link PREVIEW_MAX_WIDTH}×{@link PREVIEW_MAX_HEIGHT}, so the user sees every
 * pixel of it. The frame is the largest rectangle of the window ratio that fits
 * inside the stage; its offset is driven by the stored focus percentage with the
 * same anchor maths `background-position` uses. Everything outside the frame is
 * dimmed by the mask in SCSS.
 */
export type PreviewCrop = {
    stage: PreviewFrame;
    frame: { x: number; y: number; width: number; height: number };
};

/**
 * Computes the crop preview layout.
 *
 * Returns `null` before the picture decodes (no natural size to scale), letting
 * the caller fall back to a plain window-ratio box without a mask.
 */
export function previewCropFor(
    natural: PreviewFrame,
    pageRatio: number,
    point: BackgroundPoint,
): PreviewCrop | null {
    if (natural.width <= 0 || natural.height <= 0) return null;

    const ratio = Number.isFinite(pageRatio) && pageRatio > 0 ? pageRatio : 1;
    const fit = Math.min(PREVIEW_MAX_WIDTH / natural.width, PREVIEW_MAX_HEIGHT / natural.height);
    const stage: PreviewFrame = {
        width: natural.width * fit,
        height: natural.height * fit,
    };

    const imageRatio = stage.width / stage.height;
    let width: number;
    let height: number;

    if (imageRatio >= ratio) {
        height = stage.height;
        width = height * ratio;
    } else {
        width = stage.width;
        height = width / ratio;
    }

    return {
        stage,
        frame: {
            x: (stage.width - width) * (clampPercent(point.x) / 100),
            y: (stage.height - height) * (clampPercent(point.y) / 100),
            width,
            height,
        },
    };
}

/**
 * Inline custom properties that paint the background picture on `.ave-app`.
 *
 * The picture is a `::before` layer rather than the element's own
 * `background-image`, so the configured opacity applies to the picture alone —
 * fading the element itself would also fade the editor and the sidebar. `cover`
 * implements the "fill the height for landscape pictures, the width for portrait
 * ones" rule: the shorter axis is scaled up until both are covered, and the
 * overflow is clipped by the window. `background-position` picks the visible part
 * from the stored focus point; the opacity arrives as `0..100` percent.
 */
export function backgroundImageStyle(
    url: string,
    point: BackgroundPoint,
    opacity = 100,
): CSSProperties {
    return {
        "--ave-background-image": `url("${url}")`,
        "--ave-background-position": `${clampPercent(point.x)}% ${clampPercent(point.y)}%`,
        "--ave-background-opacity": String(Math.min(100, Math.max(0, opacity)) / 100),
    } as CSSProperties;
}

/**
 * Converts a pointer drag into a new focus point by moving the crop frame.
 *
 * The frame (the part the window keeps) travels inside `bounds` (the whole
 * picture); that slack is the only room the frame has. Dragging the pointer
 * right moves the frame right, revealing more of the picture's right side —
 * which is a higher position percentage (0 % pins the crop to the left edge,
 * 100 % to the right one), hence the addition. An axis without slack keeps its
 * percentage: there is nothing to move through there.
 */
export function dragBackgroundPoint(
    start: BackgroundPoint,
    deltaX: number,
    deltaY: number,
    frame: PreviewFrame,
    bounds: PreviewFrame,
): BackgroundPoint {
    const overflowX = Math.max(0, bounds.width - frame.width);
    const overflowY = Math.max(0, bounds.height - frame.height);

    return {
        x: overflowX > 0 ? clampPercent(start.x + (deltaX / overflowX) * 100) : start.x,
        y: overflowY > 0 ? clampPercent(start.y + (deltaY / overflowY) * 100) : start.y,
    };
}
