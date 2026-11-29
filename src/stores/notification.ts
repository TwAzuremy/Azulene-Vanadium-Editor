import { create } from "zustand/react";
import { log } from "@/log/log.ts";

/**
 * Global notification queue, backed by Zustand.
 *
 * Notifications are plain data in {@link useNotificationStore}; the
 * `<AveNotification />` renderer mounted once in `App` paints them in the
 * top-right corner. That split is what makes {@link notification} usable from
 * anywhere — a component, an event handler, or a module function — without a
 * hook or a context provider, as long as the app has rendered the renderer.
 *
 * A notification lives in the store until the renderer has played its exit
 * animation: `dismiss` only marks it `leaving`, and the renderer calls `remove`
 * when the fly-out finishes. Callers that want to close one early call
 * {@link notification.dismiss} with the id returned by the level helpers.
 */

/** Severity of a notification; also the name of the icon and the colour token it uses. */
export type NotificationLevel = "info" | "warning" | "error" | "success";

/** One queued notification, as stored and rendered. */
export type NotificationItem = {
    /** Unique, monotonically increasing id; also the renderer's list key. */
    id: number;

    level: NotificationLevel;

    /** Text shown in the card. */
    message: string;

    /**
     * Countdown in seconds, or `undefined` to use the stylesheet default.
     * A negative value disables the countdown, so the card stays until closed.
     */
    duration?: number;

    /** Whether the close button is rendered; forced to `true` when there is no countdown. */
    closable: boolean;

    /** Set by `dismiss`; the renderer plays the fly-out and then removes the card. */
    leaving: boolean;
};

/**
 * Countdown used when neither the caller nor the stylesheet provides one, in
 * seconds. Mirrors the `--countdown` default in `ave-notification.scss`.
 */
export const NOTIFICATION_FALLBACK_SECONDS = 3;

type NotificationState = {
    /** Queue in insertion order; the renderer appends new cards at the bottom. */
    items: NotificationItem[];

    /**
     * Enqueues a notification and returns its id (for an early `dismiss`).
     *
     * `duration` is in seconds: omit it for the stylesheet default, pass a
     * negative number to keep the card until it is closed. A card without a
     * countdown must stay closable, so `closable: false` is overridden — with a
     * warning on the app log and the console — rather than trapping the user
     * with a card that never goes away.
     */
    push: (
        level: NotificationLevel,
        message: string,
        duration?: number,
        closable?: boolean,
    ) => number;

    /** Starts the fly-out; the renderer removes the card once it has finished. */
    dismiss: (id: number) => void;

    /** Drops the card from the queue; called by the renderer after the fly-out. */
    remove: (id: number) => void;
};

/** Monotonic counter stamping each notification. */
let seq = 0;

/**
 * Supplies the configured countdown for notifications that omit one.
 *
 * Registered by `main.tsx` after the configuration loads. A resolver rather
 * than a direct config read keeps this store independent of the settings layer
 * (and free of an import cycle) while still following a value that changes at
 * runtime.
 */
let defaultDurationResolver: (() => number | undefined) | null = null;

/**
 * Installs the resolver used for notifications created without a `duration`;
 * pass `null` to fall back to the stylesheet default again.
 */
export function setDefaultDurationResolver(resolver: (() => number | undefined) | null): void {
    defaultDurationResolver = resolver;
}

/**
 * Zustand hook for the notification queue. Mount exactly **one** renderer
 * reading from it; prefer the {@link notification} facade outside React.
 */
export const useNotificationStore = create<NotificationState>((set) => ({
    items: [],

    push: (level, message, duration, closable = true) => {
        const resolved = duration ?? defaultDurationResolver?.();
        const persistent = resolved !== void 0 && resolved < 0;
        let manualClose = closable;

        if (persistent && !closable) {
            manualClose = true;

            const warning =
                `Notification "${message}" disables both its countdown and its close button; ` +
                "manual close stays enabled so it can still be dismissed.";

            log.warn(warning);
            console.warn(`[notification] ${warning}`);
        }

        const id = ++seq;
        log.debug(
            "Queued a",
            level,
            "notification:",
            message,
            "| duration:",
            resolved ?? "stylesheet default",
            "| closable:",
            manualClose,
        );

        set((state) => ({
            items: [
                ...state.items,
                { id, level, message, duration: resolved, closable: manualClose, leaving: false },
            ],
        }));

        return id;
    },

    dismiss: (id) => {
        log.debug("Dismissing the notification:", id);
        set((state) => ({
            items: state.items.map((item) => (item.id === id ? { ...item, leaving: true } : item)),
        }));
    },

    remove: (id) => {
        log.debug("Removing the notification:", id);
        set((state) => ({ items: state.items.filter((item) => item.id !== id) }));
    },
}));

/** Signature shared by the four level helpers. */
type Notify = (message: string, duration?: number, closable?: boolean) => number;

/**
 * Non-React facade over {@link useNotificationStore}: every call is just
 * `getState()`, so it works from components, events and module functions alike.
 *
 * @example
 * ```ts
 * notification.info("Workspace loaded");
 * notification.error("Save failed", 5);          // five-second countdown
 * notification.warning("Reconnecting…", -1);     // stays until closed
 * ```
 */
export const notification: Record<NotificationLevel, Notify> & {
    /** Closes the notification with this id before its countdown ends. */
    dismiss: (id: number) => void;
} = {
    info: (message, duration, closable) =>
        useNotificationStore.getState().push("info", message, duration, closable),

    warning: (message, duration, closable) =>
        useNotificationStore.getState().push("warning", message, duration, closable),

    error: (message, duration, closable) =>
        useNotificationStore.getState().push("error", message, duration, closable),

    success: (message, duration, closable) =>
        useNotificationStore.getState().push("success", message, duration, closable),

    dismiss: (id) => useNotificationStore.getState().dismiss(id),
};
