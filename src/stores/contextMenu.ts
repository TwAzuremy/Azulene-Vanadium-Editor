import { ReactNode, useEffect, useRef } from "react";
import { create } from "zustand/react";

/**
 * Global, single-instance context-menu state, backed by Zustand.
 *
 * The menu is opened by {@link AveContextMenu}, which listens for `contextmenu`
 * on the document, suppresses the platform menu app-wide, and only opens the
 * custom menu when the event target sits inside an element carrying
 * `data-context-menu="enable"`. Which buttons appear is decided by the
 * registered {@link AveContextMenuProvider}s: the listener resolves the deepest
 * enabled element, asks every provider in turn, and stores the content of the
 * first match. Components declare their menu with {@link useContextMenuProvider}
 * (or {@link registerContextMenuProvider} outside React), so one global menu can
 * serve any number of right-click targets.
 *
 * React code reads {@link useContextMenuStore}; everything else uses
 * {@link contextMenu}.
 */

/** Attribute that opts an element (and its subtree) into the custom menu. */
export const CONTEXT_MENU_ATTRIBUTE = "data-context-menu";

/** The only {@link CONTEXT_MENU_ATTRIBUTE} value that enables the menu. */
export const CONTEXT_MENU_ENABLE_VALUE = "enable";

/** Attribute value that excludes an element (and its subtree) from the menu. */
export const CONTEXT_MENU_DISABLE_VALUE = "disable";

/**
 * Selector for the nearest element that enabled the menu. `closest()` walks
 * ancestors, so the attribute on `body` / `html` enables it everywhere while an
 * element deeper in the tree still works as a local opt-in.
 */
export const CONTEXT_MENU_ENABLE_SELECTOR = `[${CONTEXT_MENU_ATTRIBUTE}="${CONTEXT_MENU_ENABLE_VALUE}"]`;

/**
 * Selector for an element that opts its subtree out. It wins over any enabling
 * ancestor, so an interactive surface hosted inside an enabled area (for
 * example the editor's search panel) can keep the menu away.
 */
export const CONTEXT_MENU_DISABLE_SELECTOR = `[${CONTEXT_MENU_ATTRIBUTE}="${CONTEXT_MENU_DISABLE_VALUE}"]`;

/** Class of the rendered menu root; also used to recognise events inside it. */
export const CONTEXT_MENU_CLASS = "ave-context-menu";

/**
 * Everything the menu knows about the right-click it was opened for.
 *
 * `target` is the deepest element under the pointer — frequently an `<svg>` or
 * `<span>` inside the element the app actually cares about — while `enabled` is
 * the nearest ancestor-or-self that opted in. Consumers usually branch on
 * `target`, e.g. `target.closest("[data-file-path]")`.
 */
export type AveContextMenuContext = {
    /** Deepest element under the pointer; may be an SVG element. */
    target: Element;

    /** Nearest ancestor-or-self carrying `data-context-menu="enable"`. */
    enabled: Element;
};

/**
 * Function form of menu content, invoked with the right-click context and a
 * `close` helper, so a menu can act on the element that was clicked without
 * threading it through props.
 */
export type AveContextMenuRender = (
    api: AveContextMenuContext & { close: () => void },
) => ReactNode;

/**
 * Declares the buttons for a class of right-click targets.
 *
 * `match` decides whether this provider owns the right-click; `content` is
 * called only for the winner, so it may inspect `context` freely (cast
 * `target` to `HTMLElement` for `dataset`) and return either a node or an
 * {@link AveContextMenuRender}.
 */
export type AveContextMenuProvider = {
    /** Whether this provider handles the right-click. */
    match: (context: AveContextMenuContext) => boolean;

    /** Content for the matched right-click; `null` renders an empty menu. */
    content: (context: AveContextMenuContext) => ReactNode | AveContextMenuRender | null;
};

/**
 * Input to {@link ContextMenuState.open}. Coordinates are **page** coordinates
 * (viewport position plus scroll), matching the menu's `position: absolute`.
 */
export type AveContextMenuOptions = AveContextMenuContext & {
    /** Horizontal page coordinate, usually `event.clientX + window.scrollX`. */
    x: number;

    /** Vertical page coordinate, usually `event.clientY + window.scrollY`. */
    y: number;

    /** Buttons to render; the provider's `content` normally supplies this. */
    content?: ReactNode | AveContextMenuRender | null;
};

/**
 * Store state and actions. Not exported: use {@link useContextMenuStore} or
 * {@link contextMenu}.
 */
type ContextMenuState = {
    /** Generation stamp, bumped by every `open`; remounts the content. */
    id: number;

    /** Whether the menu should be visible; drives the `data-show` attribute. */
    show: boolean;

    /** Horizontal page coordinate of the right-click. */
    x: number;

    /** Vertical page coordinate of the right-click. */
    y: number;

    /** Deepest element under the pointer when the menu opened. */
    target: Element | null;

    /** Element that enabled the menu. */
    enabled: Element | null;

    /** Content of the current menu; kept after `close` so an exit transition can run. */
    content: ReactNode | AveContextMenuRender | null;

    /**
     * Opens the menu at the given page coordinates, replacing any menu that is
     * already open.
     */
    open: (opts: AveContextMenuOptions) => void;

    /** Hides the menu. Safe to call when it is already hidden. */
    close: () => void;
};

/** Monotonic counter stamping each `open`; the renderer uses it as a React key. */
let seq = 0;

/**
 * Zustand hook for the context-menu store. Mount exactly **one** renderer
 * reading from it; prefer the {@link contextMenu} facade outside React.
 */
export const useContextMenuStore = create<ContextMenuState>((set, get) => ({
    id: 0,
    show: false,
    x: 0,
    y: 0,
    target: null,
    enabled: null,
    content: null,

    open: ({ x, y, target, enabled, content = null }) => {
        set({ id: ++seq, show: true, x, y, target, enabled, content });
    },

    close: () => {
        // Guarded so a stray `close` (outside mousedown on every interaction)
        // does not wake subscribers.
        if (!get().show) return;
        set({ show: false });
    },
}));

/**
 * Registered providers, in registration order. Resolution walks the list
 * **forwards**, so the first match wins.
 *
 * That order plays well with React: effects run child-first, so a nested
 * surface (a file row inside a file list) registers before the components that
 * contain it, and therefore beats a broader fallback menu. Within one
 * component, declare the most specific provider first — a provider whose
 * `match` also accepts the narrower target would otherwise shadow it.
 */
const providers: AveContextMenuProvider[] = [];

/**
 * Adds a provider and returns its unregister function.
 *
 * Prefer {@link useContextMenuProvider} inside components: it keeps `match` and
 * `content` fresh without re-registering on every render. This function exists
 * for non-component call sites.
 */
export function registerContextMenuProvider(provider: AveContextMenuProvider): () => void {
    providers.push(provider);

    return () => {
        const index = providers.indexOf(provider);
        if (index !== -1) providers.splice(index, 1);
    };
}

/**
 * Returns the first provider that handles `context`, or `null` when nobody
 * claimed it — in which case the menu still opens, just empty.
 */
export function resolveContextMenuProvider(
    context: AveContextMenuContext,
): AveContextMenuProvider | null {
    for (const provider of providers) {
        if (provider.match(context)) return provider;
    }

    return null;
}

/**
 * Registers a context-menu provider for as long as the calling component is
 * mounted.
 *
 * The latest `match` / `content` are read through refs, so inline closures are
 * fine and the provider is *not* re-registered on every render — which also
 * keeps its precedence stable across re-renders.
 */
export function useContextMenuProvider(
    match: (context: AveContextMenuContext) => boolean,
    content: (context: AveContextMenuContext) => ReactNode | AveContextMenuRender | null,
): void {
    const matchRef = useRef(match);
    const contentRef = useRef(content);

    // Keep the refs current without touching the registry ordering.
    useEffect(() => {
        matchRef.current = match;
        contentRef.current = content;
    });

    useEffect(
        () =>
            registerContextMenuProvider({
                match: (context) => matchRef.current(context),
                content: (context) => contentRef.current(context),
            }),
        [],
    );
}

/**
 * Non-React facade over {@link useContextMenuStore}: every method is just
 * `getState()`, so there is no subscription and no re-render.
 */
export const contextMenu = {
    /** Shorthand for `useContextMenuStore.getState().open(opts)`. */
    open: (opts: AveContextMenuOptions) => useContextMenuStore.getState().open(opts),

    /** Shorthand for `useContextMenuStore.getState().close()`. */
    close: () => useContextMenuStore.getState().close(),
};
