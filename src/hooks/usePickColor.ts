import { type Event, listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
    COLOR_PICK_CANCELLED_EVENT,
    COLOR_PICK_PICKED_EVENT,
    COLOR_PICK_PREVIEW_EVENT,
    colorApi,
    type ColorPick,
} from "@/api/color.ts";
import { isTauriRuntime } from "@/lib/tauri/env.ts";
import { log } from "@/log/log.ts";

/** Why a sampling attempt ended, as far as the caller needs to care. */
export type PickColorOutcome =
    { status: "picked"; color: string } | { status: "cancelled" } | { status: "unavailable" };

/** Controller returned by {@link usePickColor}. */
export interface ScreenColorPicker {
    /** Whether a pick is in flight; the trigger button stays disabled meanwhile. */
    busy: boolean;

    /**
     * Colour currently under the cursor, updated live while the user moves the
     * pointer. `null` when no session is open or before the first move.
     */
    preview: string | null;

    /** Opens a pick session and resolves with what happened. */
    pick: () => Promise<PickColorOutcome>;
}

/**
 * Samples a colour from anywhere on screen.
 *
 * The runtime decides the mechanism, because the two engines cannot share one:
 *
 * - **Tauri** opens a session on the shell, which samples the pixel under the
 *   cursor as it moves and ends the session on a left click. The preview stream
 *   is what makes the picker feel live rather than a delayed snapshot. The
 *   browser EyeDropper API is deliberately *not* used there: WebView2 advertises
 *   `EyeDropper` but every `open()` rejects with an `AbortError` after a few
 *   milliseconds, so calling it would only ever produce a failure.
 * - **A plain browser** uses `EyeDropper.open()`, which has no live preview. A
 *   user cancel rejects with `AbortError`; that is handled silently, since
 *   cancelling is a normal exit.
 *
 * Both paths resolve `unavailable` instead of throwing, so a caller only has to
 * branch on the outcome and can show one message for every failure.
 */
export function usePickColor(): ScreenColorPicker {
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState<string | null>(null);

    /** Re-entrancy guard: a second click while sampling must not open a session. */
    const runningRef = useRef(false);

    /** Resolver of the in-flight `pick()`; called at most once per attempt. */
    const settleRef = useRef<((outcome: PickColorOutcome) => void) | null>(null);

    /** Set on unmount so a late native event does not update a dead component. */
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;

        return () => {
            mountedRef.current = false;

            // A session left open would keep the global mouse hook installed, so
            // the shell is told to close it. Settling first lets the pending
            // `pick()` unwind through its own cleanup.
            if (runningRef.current) {
                runningRef.current = false;
                settleRef.current?.({ status: "cancelled" });
                settleRef.current = null;
                void colorApi
                    .stop()
                    .catch((error) =>
                        log.warn("Failed to close the colour picker session.", error),
                    );
            }
        };
    }, []);

    const pick = useCallback(async (): Promise<PickColorOutcome> => {
        if (runningRef.current) return { status: "cancelled" };

        runningRef.current = true;
        if (mountedRef.current) {
            setBusy(true);
            setPreview(null);
        }

        try {
            if (!isTauriRuntime()) return await pickWithEyeDropper();

            return await runNativeSession((color) => {
                if (mountedRef.current) setPreview(color);
            }, settleRef);
        } finally {
            runningRef.current = false;
            if (mountedRef.current) {
                setBusy(false);
                setPreview(null);
            }
        }
    }, []);

    return { busy, preview, pick };
}

/**
 * Runs one shell session: subscribes to the three events, opens the session,
 * and waits for the verdict.
 *
 * Listeners are attached *before* the session starts, because the first
 * preview can arrive while `start` is still settling on the IPC round trip.
 */
async function runNativeSession(
    onPreview: (color: string) => void,
    settleRef: RefObject<((outcome: PickColorOutcome) => void) | null>,
): Promise<PickColorOutcome> {
    const settled = new Promise<PickColorOutcome>((resolve) => {
        settleRef.current = resolve;
    });

    const unlisten: (() => void)[] = [];

    try {
        unlisten.push(
            await listen<ColorPick>(COLOR_PICK_PREVIEW_EVENT, (event: Event<ColorPick>) => {
                onPreview(event.payload.color);
            }),
            await listen<ColorPick>(COLOR_PICK_PICKED_EVENT, (event: Event<ColorPick>) => {
                settleRef.current?.({ status: "picked", color: event.payload.color });
            }),
            await listen(COLOR_PICK_CANCELLED_EVENT, () => {
                settleRef.current?.({ status: "cancelled" });
            }),
        );

        await colorApi.start();

        return await settled;
    } catch (error) {
        // No IPC bridge, an unsupported platform, or the shell refusing to open
        // a second session: all of them mean "no picker here", not a crash.
        log.warn("Native screen sampling is unavailable; the picker has no fallback.", error);

        return { status: "unavailable" };
    } finally {
        settleRef.current = null;

        for (const stopListening of unlisten) stopListening();

        // Closing an already finished session is a no-op on the shell side.
        await colorApi
            .stop()
            .catch((error) => log.warn("Failed to close the colour picker session.", error));
    }
}

/** Samples through the browser API, treating a cancel as a normal exit. */
async function pickWithEyeDropper(): Promise<PickColorOutcome> {
    if (window.EyeDropper === undefined) {
        log.warn("This browser has no EyeDropper API; screen sampling is unavailable.");

        return { status: "unavailable" };
    }

    try {
        const result = await new window.EyeDropper().open();

        return { status: "picked", color: result.sRGBHex };
    } catch (error) {
        // Escape, right-click and an aborted signal all reject with AbortError.
        // Nothing went wrong, so the cancel is swallowed without a log line.
        if (isAbortError(error)) return { status: "cancelled" };

        log.warn("EyeDropper failed; screen sampling is unavailable.", error);

        return { status: "unavailable" };
    }
}

/** Whether `error` is the `AbortError` the browser API rejects with on cancel. */
function isAbortError(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "name" in error &&
        (error as { name?: unknown }).name === "AbortError"
    );
}
