import "./ave-notification.scss";
import React, { useEffect, useLayoutEffect, useRef } from "react";
import { gsap } from "gsap";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import { cssTimeToSeconds, getCssVar } from "@features/element/cssUtils.ts";
import {
    NOTIFICATION_FALLBACK_SECONDS,
    useNotificationStore,
    type NotificationItem,
} from "@/stores/notification.ts";

/** Horizontal offset the card starts from, and leaves towards, in pixels. */
const FLY_DISTANCE = 64;

/** Extra distance past the card's own width so the fly-out clears the window edge. */
const EXIT_GAP = 24;

/**
 * Motion tokens from `src/styles/index.scss`: the fly-in/out use the fast step,
 * the shift of the remaining cards uses the base one.
 */
const FLY_DURATION_VAR = "--duration-fast";
const FLIP_DURATION_VAR = "--duration-base";

/** Seconds used when a token is unavailable, matching its stylesheet default. */
const FLY_DURATION_FALLBACK = 0.2;
const FLIP_DURATION_FALLBACK = 0.3;

/**
 * Reads a duration token off `element` (so a subtree override applies) and
 * converts it to the seconds gsap expects, falling back when the token is
 * missing or holds something that is not a literal time.
 */
function readDuration(token: string, element: Element | null, fallback: number): number {
    if (element === null) return fallback;
    return cssTimeToSeconds(getCssVar(token, element), element) ?? fallback;
}

/** Skips every motion when the OS asks for reduced motion. */
function prefersReducedMotion(): boolean {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * One notification card.
 *
 * Owns its own lifetime: it reads the countdown from the element's computed
 * `--countdown` (so a stylesheet override and the progress bar agree), plays the
 * fly-in on mount and the fly-out after `dismiss`, and tells the store to drop
 * it once the fly-out has finished.
 */
function NotificationCard({ item }: { item: NotificationItem }) {
    const dismiss = useNotificationStore((state) => state.dismiss);
    const remove = useNotificationStore((state) => state.remove);

    const cardRef = useRef<HTMLDivElement>(null);

    /** Starts every card's entrance exactly once, even across a StrictMode remount. */
    const enteredRef = useRef(false);

    const autoClose = item.duration === undefined || item.duration >= 0;

    useLayoutEffect(() => {
        const card = cardRef.current;
        if (card === null || enteredRef.current) return;
        enteredRef.current = true;

        if (prefersReducedMotion()) {
            gsap.set(card, { x: 0, opacity: 1 });
            return;
        }

        gsap.fromTo(
            card,
            { x: FLY_DISTANCE, opacity: 0 },
            {
                x: 0,
                opacity: 1,
                duration: readDuration(FLY_DURATION_VAR, card, FLY_DURATION_FALLBACK),
                ease: "power2.out",
            },
        );
    }, []);

    // Countdown: the CSS animation and the auto-close timer must read the same
    // duration, otherwise the bar empties before (or after) the card leaves.
    useEffect(() => {
        if (!autoClose || item.leaving) return;

        const card = cardRef.current;
        const seconds =
            card === null ? null : cssTimeToSeconds(getCssVar("--countdown", card), card);
        const milliseconds = (seconds ?? item.duration ?? NOTIFICATION_FALLBACK_SECONDS) * 1000;

        const timer = window.setTimeout(() => dismiss(item.id), milliseconds);

        return () => window.clearTimeout(timer);
    }, [autoClose, dismiss, item.duration, item.id, item.leaving]);

    // Fly-out. Removal runs on a timer instead of the tween's `onComplete` so a
    // stalled animation clock (headless rendering, a background tab) cannot
    // strand the card in the queue.
    useEffect(() => {
        if (!item.leaving) return;

        const card = cardRef.current;
        if (card === null) {
            remove(item.id);
            return;
        }

        if (prefersReducedMotion()) {
            remove(item.id);
            return;
        }

        const duration = readDuration(FLY_DURATION_VAR, card, FLY_DURATION_FALLBACK);

        gsap.to(card, {
            x: card.offsetWidth + EXIT_GAP,
            opacity: 0,
            duration,
            ease: "power2.in",
        });

        const timer = window.setTimeout(() => remove(item.id), duration * 1000);

        return () => {
            window.clearTimeout(timer);
            gsap.killTweensOf(card);
        };
    }, [item.id, item.leaving, remove]);

    return (
        <div
            ref={cardRef}
            className={"ave-notification"}
            data-level={item.level}
            data-id={item.id}
            data-countdown={String(autoClose)}
            data-leaving={item.leaving ? "true" : undefined}
            title={item.message}
            role={"status"}
            style={
                item.duration === undefined || item.duration < 0
                    ? undefined
                    : ({ "--countdown": `${item.duration}s` } as React.CSSProperties)
            }
        >
            <AveIcon className={"ave-notification__icon"} name={item.level} size={"large"} />
            <span className={"ave-notification__message"}>{item.message}</span>
            {item.closable ? (
                <AveButton
                    className={"ave-notification__close"}
                    aria-label={"Close notification"}
                    icon={<AveIcon name={"close"} />}
                    size={"large"}
                    onClick={() => dismiss(item.id)}
                />
            ) : null}
            {autoClose ? <div className={"ave-notification__progress"} /> : null}
        </div>
    );
}

/**
 * Paints the store's notifications in the top-right corner.
 *
 * Mount **once**, from `App`, next to the dialog and context-menu renderers.
 * New cards append at the bottom; when one leaves, the cards below it animate
 * up to their new position (a FLIP pass comparing the previous layout with the
 * current one), instead of jumping.
 *
 * Native attributes are not forwarded: this is a fixed application surface, not
 * a reusable box.
 */
function AveNotification() {
    const items = useNotificationStore((state) => state.items);

    const listRef = useRef<HTMLDivElement>(null);

    /** Card tops as of the previous commit, keyed by notification id. */
    const topsRef = useRef(new Map<number, number>());

    // FLIP: measure where each surviving card used to be, then animate it from
    // that offset to its new slot. Runs in the layout phase so the shift starts
    // in the same frame the removed card disappears.
    useLayoutEffect(() => {
        if (items.length === 0) {
            topsRef.current.clear();
            return;
        }

        const list = listRef.current;
        if (list === null) return;

        const previous = topsRef.current;
        const next = new Map<number, number>();
        const duration = readDuration(FLIP_DURATION_VAR, list, FLIP_DURATION_FALLBACK);

        for (const child of Array.from(list.children)) {
            if (!(child instanceof HTMLElement)) continue;

            const id = Number(child.dataset.id);
            const top = child.getBoundingClientRect().top;
            next.set(id, top);

            const before = previous.get(id);
            if (before === undefined || Math.abs(before - top) < 0.5) continue;
            if (prefersReducedMotion()) continue;

            gsap.fromTo(
                child,
                { y: before - top },
                { y: 0, duration, ease: "power2.out", overwrite: "auto" },
            );
        }

        topsRef.current = next;
    }, [items]);

    if (items.length === 0) return null;

    return (
        <div
            ref={listRef}
            className={"ave-notifications"}
            role={"region"}
            aria-label={"Notifications"}
        >
            {items.map((item) => (
                <NotificationCard key={item.id} item={item} />
            ))}
        </div>
    );
}

export default AveNotification;
