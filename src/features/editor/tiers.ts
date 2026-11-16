import type { EditorConfig, FileMeta } from "@/bindings.ts";

/**
 * How a file should be presented.
 *
 * Mirrors the tiers in `docs/file-io.md`: A/B are editable in CodeMirror, C is
 * CodeMirror but read-only and minimal, D is the windowed viewer, E is refused.
 */
export type FileTier = "a" | "b" | "c" | "d" | "e";

/** Everything the open path needs to decide once `stat_file` returned. */
export type TierDecision = {
    tier: FileTier;
    mode: "editor" | "large";
    readOnly: boolean;
    wrap: boolean;
    full: boolean;
};

/**
 * Chooses a tier from the stat result and the configured thresholds.
 *
 * `maxLineLen` is the sampled estimate from the backend; the exact value is
 * measured after decoding and can downgrade wrapping/editing further.
 */
export function decideTier(meta: FileMeta, config: EditorConfig): TierDecision {
    const medium = config.mediumFileBytes ?? 1024 * 1024;
    const large = config.largeFileBytes ?? 10 * 1024 * 1024;
    const huge = config.hugeFileBytes ?? 50 * 1024 * 1024;
    const maxOpen = config.maxOpenBytes ?? 500 * 1024 * 1024;
    const readOnlyAbove = config.readOnlyAboveBytes ?? 10 * 1024 * 1024;

    if (meta.size > maxOpen) {
        return { tier: "e", mode: "large", readOnly: true, wrap: false, full: false };
    }

    if (meta.size > huge) {
        return { tier: "d", mode: "large", readOnly: true, wrap: false, full: false };
    }

    // A single sampled line above 64 KiB means the file is minified enough that
    // syntax highlighting and wrapping would both stall the view.
    const singleLine = meta.maxLineLen > 64 * 1024;

    if (meta.size > large || meta.size > readOnlyAbove) {
        return {
            tier: "c",
            mode: "editor",
            readOnly: true,
            wrap: false,
            full: false,
        };
    }

    if (singleLine) {
        return { tier: "b", mode: "editor", readOnly: true, wrap: false, full: true };
    }

    return {
        tier: meta.size > medium ? "b" : "a",
        mode: "editor",
        readOnly: false,
        wrap: meta.maxLineLen <= 8 * 1024,
        full: true,
    };
}

/** Re-checks wrapping/read-only after the exact maximum line length is known. */
export function refineForLongestLine(
    decision: TierDecision,
    longestLineChars: number,
): TierDecision {
    if (decision.mode !== "editor") return decision;
    if (longestLineChars > 64 * 1024) {
        return { ...decision, readOnly: true, wrap: false, full: false };
    }
    if (longestLineChars > 8 * 1024) {
        return { ...decision, wrap: false };
    }
    return decision;
}
