import { AppError } from "../bindings";

/**
 * The set of error kinds the backend can report, extracted from the generated
 * {@link AppError} union.
 *
 * `AppError` is internally tagged (`{ kind, message }`, see `error.rs`), so each variant's
 * tag is the `kind` string on the wire; a new Rust variant shows up here automatically
 * the next time `bindings.ts` is regenerated.
 */
export type ErrorKind = AppError extends { kind: infer K } ? K : never;

/**
 * Default user-facing messages for {@link AppError} values that arrive without a usable
 * `message`.
 *
 * Keep sparse — most variants carry a meaningful message, and a fallback here masks a
 * real description. Anything unlisted falls through to `"Uncategorized error: <kind>"` in
 * {@link normalizeError}.
 */
const FALLBACK_MESSAGE: Partial<Record<ErrorKind, string>> = {
    Forbidden: "You do not have permission to perform this action.",
};

/**
 * Normalized error type used everywhere the frontend handles IPC failures.
 *
 * Errors crossing the Tauri IPC boundary are deserialized into **plain objects** and lose
 * their prototype, so `instanceof Error` / `instanceof IpcError` is `false` on raw values
 * and `message` may be absent. Route every value through {@link normalizeError} first;
 * from then on `instanceof IpcError` is safe and `kind` can be branched on:
 *
 * - a backend {@link ErrorKind} (`"NotFound"`, `"Forbidden"`, …) for a structured error,
 * - `"Transport"` when the IPC call itself failed,
 * - `"Unknown"` when the value could not be classified.
 */
export class IpcError extends Error {
    /** Error category; prefer {@link IpcError.is} over comparing `kind` directly. */
    readonly kind: ErrorKind | "Unknown" | "Transport";

    /** The original value that produced this error, kept for logging and diagnostics. */
    override readonly cause?: unknown;

    constructor(kind: ErrorKind | "Unknown" | "Transport", message?: string, cause?: unknown) {
        super(message);
        this.name = "IpcError";
        this.kind = kind;
        this.cause = cause;
    }

    /**
     * Tests whether this error belongs to the given category. Equivalent to
     * `err.kind === kind`, but reads better in conditionals.
     */
    is(kind: ErrorKind | "Unknown" | "Transport"): boolean {
        return this.kind === kind;
    }
}

/**
 * Type guard for the structured error shape the backend emits (`{ kind, message? }`).
 *
 * Only `kind` is required to classify; `message` is optional and handled in
 * {@link normalizeError}. Deliberately loose about unknown kinds: the frontend may be
 * older than the backend, and such a kind should be surfaced rather than downgraded to
 * `"Unknown"`.
 */
function isAppErrorPayload(v: unknown): v is { kind: string; message?: string } {
    return (
        typeof v === "object" &&
        v !== null &&
        typeof (v as Record<string, unknown>).kind === "string"
    );
}

/**
 * Converts any thrown value into an {@link IpcError}.
 *
 * Classification order:
 *
 * 1. already an `IpcError` → returned as-is (idempotent);
 * 2. `{ kind, message? }` → that kind; `message` falls back to
 *    {@link FALLBACK_MESSAGE}, then `"Uncategorized error: <kind>"`;
 * 3. string → `"Unknown"` with the string as the message;
 * 4. plain `Error` → `"Unknown"` with `error.message`;
 * 5. object with a string `message` → `"Transport"`, the shape Tauri produces
 *    when `invoke` itself fails, distinct from a command *reporting* an error;
 * 6. other objects → `JSON.stringify` (falls through if that throws);
 * 7. anything else → `"Unknown"` with `String(raw)`.
 *
 * The original value is always preserved as {@link IpcError.cause}.
 */
export function normalizeError(raw: unknown): IpcError {
    // Idempotent: already-normalized errors pass through untouched.
    if (raw instanceof IpcError) return raw;

    // Structured backend error: `{ kind, message? }` from an `AppError`.
    if (isAppErrorPayload(raw)) {
        // The guard only proves `kind` is a string; a kind missing from
        // `ErrorKind` (version skew) still flows through.
        const kind = raw.kind as ErrorKind;
        const message =
            raw.message ??
            // Then a kind-specific fallback, then a generic default.
            FALLBACK_MESSAGE[kind] ??
            `Uncategorized error: ${raw.kind}`;
        return new IpcError(kind, message, raw);
    }

    if (typeof raw === "string") return new IpcError("Unknown", raw, raw);
    if (raw instanceof Error) return new IpcError("Unknown", raw.message, raw);

    // Tauri produces this shape when `invoke` itself fails; a string rejection
    // is treated as `"Unknown"` above because it can come from anywhere.
    if (typeof raw === "object" && raw !== null) {
        const m = (raw as Record<string, unknown>).message;
        if (typeof m === "string") return new IpcError("Transport", m, raw);
        try {
            // No usable message: stringify the object. Throws on cycles.
            return new IpcError("Unknown", JSON.stringify(raw), raw);
        } catch {
            /* Circular references, etc., go below */
        }
    }

    // Last resort: `null`, `undefined`, numbers, symbols, … Never throws.
    return new IpcError("Unknown", String(raw), raw);
}
