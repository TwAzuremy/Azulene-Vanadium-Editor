import {combinedClassName} from "@/features/element/idProcessing";
import {ComponentSize} from "@/types/components/component.type";
import React, {ForwardedRef, forwardRef, lazy, memo, Suspense, SVGProps, useCallback, useMemo, useRef} from "react";

import "./AveIcon.scss";
import { log } from "@/log/log.ts";

/**
 * `AveIconProps` Interface
 *
 * Defines the expected properties for the `AveIcon` component, which renders an SVG icon.
 * The properties include the name of the icon, its size, an optional render callback, and other configuration options.
 *
 * @property {string} name - The name of the SVG icon to render. This should correspond to the icon file.
 * @property {ComponentSize} [size] - The size of the icon. Can be one of `'small'`, `'medium'`, or `'large'`. If not provided, defaults to a standard size.
 * @property {boolean} [lockSize] - FForce the icon to stay at a fixed size, unaffected by any external styles.
 * @property {function} [onRender] - A callback function that is invoked once the icon is rendered. This is useful for triggering actions or events after rendering.
 */
interface AveIconProps extends SVGProps<SVGSVGElement> {
    name: string;
    size?: ComponentSize;
    lockSize?: boolean;
    onRender?: (...args: unknown[]) => void;
    ref?: ForwardedRef<SVGSVGElement>;
}

/**
 * A plain React component that renders an SVG (the transformed `.svg?react` module).
 */
type SvgComponent = React.FC<SVGProps<SVGSVGElement>>;

/**
 * `LazySvgComponent` Type
 *
 * A type alias for components that are lazily loaded and render SVG elements.
 * The components expect to receive `SVGProps` for rendering SVG files.
 */
type LazySvgComponent = React.LazyExoticComponent<SvgComponent>;

/**
 * `IconCache` Type
 *
 * Maps an icon name to its cached lazy component. Because `React.lazy` identity must
 * remain stable across renders (a new `lazy()` on every render would remount and
 * refetch the icon), name caches resolved lazy components here.
 */
type IconCache = Record<string, LazySvgComponent>;

/**
 * `ICON_MODULES` Constant
 *
 * A build-time registry of every SVG under `src/assets/icons/`, produced by
 * Vite's `import.meta.glob`.
 *
 * Implementation notes:
 *  - The glob pattern **must be a string literal**. Aliases such as `@assets/...`
 *    are not resolved inside `import.meta.glob`, so a root-relative path
 *    (`/src/...`) is used instead. This keeps the glob independent of the file's
 *    own location.
 *  - `query: "?react"` instructs `vite-plugin-svgr` to transform each SVG into a
 *    React component.
 *  - `import: "default"` makes each dynamic import resolved directly to the
 *    component (its default export) rather than the whole module namespace.
 *  - Each value is a lazy loader (`() => Promise<SvgComponent>`), so icons are
 *    only fetched when actually rendered.
 *
 * Keys are the full module paths (e.g. `/src/assets/icons/left.svg`), hence the
 * `endsWith` lookup later on.
 */
const ICON_MODULES = import.meta.glob("/src/assets/icons/*.svg", {
    query: "?react",
    import: "default"
}) as Record<string, () => Promise<SvgComponent>>;

/**
 * `ICON_CACHE` Constant
 *
 * A module-level cache of resolved lazy components, keyed by icon name.
 * Shared across all `AveIcon` instances so that the same icon is never wrapped in
 * more than one `lazy()` (which would break React's reconciliation for that icon).
 */
const ICON_CACHE: IconCache = {};

/**
 * `AveIcon` Component
 *
 * A React component that lazily renders an SVG icon selected by the `name` prop.
 * The icon is resolved from the build-time `ICON_MODULES` registry, wrapped in
 * `React.lazy`, and rendered inside `Suspense` so the download happens only on
 * first use. Resolved lazy components are memorised in `ICON_CACHE` to keep their
 * identity stable.
 *
 * @param {string} name - The icon name, matching a file under `src/assets/icons/`
 *   without the `.svg` extension. Case-sensitive on Linux/macOS.
 * @param {ComponentSize} [size='medium'] - Icon size; drives the
 *   `ave-icon__size--{size}` class. One of `'small' | 'medium' | 'large'`.
 * @param {boolean} [lockSize=false] - When set to `true`, it will render `data-lock-size`,
 *   so CSS can lock the icon size. This is a fallback solution.
 * @param {function} [onRender] - Invoked with the `<svg>` element after mount.
 *   Should be idempotent (StrictMode may call it twice).
 * @param {React.Ref} [ref] - Forwarded to the underlying `<svg>`, merged with the
 *   component's internal ref.
 * @param {string} [className] - Extra class names appended to the base classes.
 * @param {...SVGProps} props - Any other valid `<svg>` props are spread through.
 *
 * @returns {React.FC} A `Suspense`-wrapped icon. If `name` does not resolve to a
 *   known SVG, the component renders `null` (and logs a warning in dev).
 *
 * @example
 * // Renders a small "left" icon
 * <AveIcon name="left" size="small" />
 *
 * @example
 * // Access the mounted <svg> node
 * <AveIcon name="close" ref={svgRef} onRender={(el) => console.log(el)} />
 */
const AveIcon: React.FC<AveIconProps> = memo(
    forwardRef(
        (
            {name, size = "medium", lockSize = false, className, onRender, ...props},
            ref
        ) => {
            // Internal ref kept in sync alongside the forwarded ref, so consumers can
            // use either the forwarded `ref` or read the node indirectly if needed.
            const internalRef = useRef<SVGSVGElement>(null);

            /**
             * Combined ref callback.
             *
             * React attaches a single ref per element, but this component needs to
             * both forward the consumer's ref and capture the node internally (to
             * fire `onRender`). This callback bridges the two.
             *
             * Note: under React StrictMode the callback is invoked twice
             * (mount → unmount → mount); `onRender` must therefore be idempotent.
             */
            const combinedRef = useCallback(
                (element: SVGSVGElement | null) => {
                    if (typeof ref === "function") ref(element);
                    else if (ref) ref.current = element;

                    internalRef.current = element;

                    // Fire the render callback only once the node is actually mounted
                    if (element && onRender) onRender?.(element);
                },
                [onRender, ref]
            );

            /**
             * Resolve (or lazily create + cache) the component for `name`.
             *
             * Memorised on `name` so that:
             *  - the same `lazy()` wrapper is reused across renders (stable identity),
             *  - repeated icons across the app share a single lazily loaded chunk.
             *
             * Returns `null` when no matching SVG exists in `ICON_MODULES`; callers
             * then render nothing rather than throwing.
             */
            const Icon: LazySvgComponent | null = useMemo(() => {
                if (ICON_CACHE[name]) return ICON_CACHE[name];

                // Glob keys are full module paths; look up by file basename.
                const key = Object.keys(ICON_MODULES).find((k) => k.endsWith(`/${name}.svg`));

                // Unknown icon: degrade gracefully instead of crashing the tree.
                if (!key) {
                    if (import.meta.env.DEV) {
                        log.warn(`Icon "${name}" not found.`);
                    }

                    return null;
                }

                // `React.lazy` expects a loader that resolves to `{ default: Component }`.
                // `import: "default"` in the glob already gives us the component, so
                // re-wrap it into the required module shape.
                const load = ICON_MODULES[key];
                const Imported = lazy(() => load().then((Comp) => ({default: Comp})));

                ICON_CACHE[name] = Imported;

                return Imported;
            }, [name]);

            if (!Icon) return null;

            return (
                <Suspense fallback={null}>
                    <Icon
                        className={combinedClassName("ave-icon", `ave-icon__size--${size}`, className)}
                        {...props}
                        ref={combinedRef}
                        data-lock-size={lockSize}
                    />
                </Suspense>
            );
        }
    )
)

export default AveIcon;