import { combinedClassName } from "@/features/element/idProcessing";
import { ComponentSize } from "@type/components/component.type";
import React, {
    forwardRef,
    lazy,
    memo,
    Suspense,
    SVGProps,
    useCallback,
    useMemo,
    useRef,
} from "react";

import "./AveIcon.scss";
import { log } from "@/log/log.ts";

/**
 * `AveIcon` props. `name` is a file under `src/assets/icons/` without the `.svg`
 * extension; it is case-sensitive on Linux/macOS.
 */
interface AveIconProps extends SVGProps<SVGSVGElement> {
    name: string;
    size?: ComponentSize;
    lockSize?: boolean;
    onRender?: (...args: unknown[]) => void;
}

/** The transformed `.svg?react` module: a plain React component. */
type SvgComponent = React.FC<SVGProps<SVGSVGElement>>;

type LazySvgComponent = React.LazyExoticComponent<SvgComponent>;

/**
 * Name → cached lazy component. `React.lazy` identity must stay stable across
 * renders — a new `lazy()` per render would remount and refetch the icon — so
 * resolved components are cached at module level and shared.
 */
type IconCache = Record<string, LazySvgComponent>;

/**
 * Build-time registry of every SVG under `src/assets/icons/`, produced by Vite's
 * `import.meta.glob`.
 *
 * - The pattern **must be a string literal**, and aliases such as `@assets/...`
 *   are not resolved inside it — hence the root-relative `/src/...` path, which
 *   also keeps the glob independent of this file's location.
 * - `query: "?react"` lets `vite-plugin-svgr` transform each SVG into a React
 *   component.
 * - `import: "default"` resolves each dynamic import to the component itself
 *   rather than the whole module namespace.
 *
 * Keys are full module paths (e.g. `/src/assets/icons/left.svg`), hence the
 * `endsWith` lookup on `name`.
 */
const ICON_MODULES = import.meta.glob("/src/assets/icons/*.svg", {
    query: "?react",
    import: "default",
}) as Record<string, () => Promise<SvgComponent>>;

/**
 * Resolved lazy components, shared across all `AveIcon` instances so the same icon
 * is never wrapped in more than one `lazy()` (which would break React's
 * reconciliation for it).
 */
const ICON_CACHE: IconCache = {};

/**
 * Lazily renders the SVG icon selected by `name`: resolved from `ICON_MODULES`,
 * wrapped in `React.lazy` and rendered inside `Suspense`, so the chunk is fetched
 * on first use.
 *
 * `lockSize` renders `data-lock-size` so CSS can lock the icon size — a fallback
 * mechanism. An unknown `name` renders `null` and warns in dev instead of
 * throwing.
 */
const AveIcon = memo(
    forwardRef(
        (
            {
                name,
                size = "medium",
                lockSize = false,
                className,
                onRender,
                ...props
            }: AveIconProps,
            ref,
        ) => {
            const internalRef = useRef<SVGSVGElement>(null);

            /**
             * Bridges React's single ref slot: forwards to the consumer's `ref` and
             * captures the node internally to fire `onRender`. StrictMode runs the
             * callback twice per mount (mount → unmount → mount), so `onRender` must
             * be idempotent.
             */
            const combinedRef = useCallback(
                (element: SVGSVGElement | null) => {
                    if (typeof ref === "function") ref(element);
                    else if (ref) ref.current = element;

                    internalRef.current = element;

                    if (element && onRender) onRender?.(element);
                },
                [onRender, ref],
            );

            /**
             * Resolves (or creates and caches) the lazy component for `name`, so the
             * same `lazy()` wrapper is reused across renders and repeated icons share
             * one chunk. Returns `null` when no SVG matches, instead of throwing.
             */
            const Icon: LazySvgComponent | null = useMemo(() => {
                if (ICON_CACHE[name]) return ICON_CACHE[name];

                // Glob keys are full module paths; look up by file basename.
                const key = Object.keys(ICON_MODULES).find((k) => k.endsWith(`/${name}.svg`));

                if (!key) {
                    if (import.meta.env.DEV) {
                        log.warn(`Icon "${name}" not found.`);
                    }

                    return null;
                }

                // `React.lazy` needs a loader resolving to `{ default: Component }`;
                // `import: "default"` already gives the component, so re-wrap it.
                const load = ICON_MODULES[key];
                const Imported = lazy(() => load().then((Comp) => ({ default: Comp })));

                ICON_CACHE[name] = Imported;

                return Imported;
            }, [name]);

            if (!Icon) return null;

            return (
                <Suspense fallback={null}>
                    <Icon
                        className={combinedClassName(
                            "ave-icon",
                            `ave-icon__size--${size}`,
                            className,
                        )}
                        {...props}
                        ref={combinedRef}
                        data-lock-size={lockSize}
                    />
                </Suspense>
            );
        },
    ),
);

export default AveIcon;
