/**
 * Ambient types for the browser Eye Dropper API.
 *
 * Chromium exposes `EyeDropper` (WebView2 inherits it, but always rejects
 * `open()` there), while TypeScript's DOM library does not describe it yet.
 * The declarations stay minimal on purpose: the application only opens the
 * picker and reads the resulting colour.
 *
 * @see https://developer.mozilla.org/docs/Web/API/EyeDropper
 */

/** Result of a successful {@link EyeDropper.open} call. */
interface EyeDropperResult {
    /** The sampled colour, always 6-digit hex with a leading `#`. */
    readonly sRGBHex: string;
}

/** Options accepted by {@link EyeDropper.open}. */
interface EyeDropperOptions {
    /** Aborting the signal closes the picker as if the user had cancelled. */
    signal?: AbortSignal;
}

/** The system colour picker, one instance per `open()` call. */
interface EyeDropper {
    /**
     * Shows the magnifier until the user picks a pixel or cancels.
     *
     * Resolves with the colour, and rejects with an `AbortError` when the user
     * presses Escape, right-clicks, or the signal is aborted.
     */
    open(options?: EyeDropperOptions): Promise<EyeDropperResult>;
}

/** Constructor of {@link EyeDropper}, absent in browsers without the API. */
interface EyeDropperConstructor {
    new (): EyeDropper;
}

interface Window {
    /** The browser colour picker, or `undefined` where the engine lacks it. */
    EyeDropper?: EyeDropperConstructor;
}
