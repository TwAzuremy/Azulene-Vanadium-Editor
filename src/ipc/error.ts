import { AppError } from "../bindings";

/**
 * The set of error kinds the backend can report, extracted from the generated
 * {@link AppError} union.
 *
 * `AppError` is serialized by the Rust side as an internally tagged object
 * (`{ kind, message }`, see `error.rs`), so the *tag* of each union member is
 * exactly the set of `kind` strings that can arrive over IPC. This conditional
 * type pulls that tag out mechanically: if a new variant is added to
 * `AppError` on the Rust side, it appears here automatically the next time
 * `bindings.ts` is regenerated — no manual list to keep in sync.
 *
 * On the wire these are the PascalCase variant names (`"NotFound"`,
 * `"Validation"`, `"Internal"`, `"Forbidden"`, `"Io"`, `"Parse"`).
 */
export type ErrorKind = AppError extends { kind: infer K } ? K : never;

/**
 * Default, user-facing messages used when an {@link AppError} arrives without
 * a usable `message` field.
 *
 * Only kinds that have a sensible generic fallback are listed; anything not
 * present here falls through to `"Uncategorized error: <kind>"` in
 * {@link normalizeError}. Keep this sparse — most backend variants carry a
 * meaningful message already, and a fallback here masks a real description.
 */
const FALLBACK_MESSAGE: Partial<Record<ErrorKind, string>> = {
    Forbidden: "You do not have permission to perform this action."
}

/**
 * Normalised error type used everywhere the frontend handles IPC failures.
 *
 * ## Why this exists
 *
 * Errors crossing the Tauri IPC boundary are deserialize into **plain
 * objects**, so they lose their prototype chain. That means:
 *
 * - `raw instanceof Error` is `false` for an `AppError` returned by a command,
 * - `raw instanceof IpcError` is `false` even after it was an `IpcError` on
 *   the other side,
 * - `raw.message` may or may not exist depending on what the backend threw.
 *
 * Comparing with `instanceof` on raw values is therefore unreliable. The
 * convention is: every value that reaches application code goes through
 * {@link normalizeError} first, which converts it into an `IpcError`. From
 * that point on, `instanceof IpcError` is safe and `kind` can be used to
 * branch on the error category.
 *
 * ## Kinds
 *
 * - A backend {@link ErrorKind} (`"NotFound"`, `"Forbidden"`, …) when the
 *   command reported a structured error.
 * - `"Transport"` when the IPC call itself failed (command missing, window
 *   destroyed, serialization error, …).
 * - `"Unknown"` when the value could not be classified (string, plain
 *   `Error`, unparsable object, `null`, …).
 */
export class IpcError extends Error {
    /**
     * Error category. Use {@link IpcError.is} for readability at call sites;
     * direct comparison also works but is straightforward to typo.
     */
    readonly kind: ErrorKind | "Unknown" | "Transport";

    /**
     * The original value that produced this error, kept for logging and
     * debugging. Typed as `unknown` because it can be anything the IPC layer
     * or the backend happened to throw — never assume a shape without
     * narrowing first.
     */
    override readonly cause?: unknown;

    /**
     * Creates an {@link IpcError}.
     *
     * @param kind - Error category (a backend {@link ErrorKind}, or
     *   `"Unknown"` / `"Transport"`).
     * @param message - Human-readable description. If omitted, `Error` falls
     *   back to an empty string; prefer supplying one, even a generic
     *   fallback, so logs and toasts are useful.
     * @param cause - The original value that caused this error. Preserved for
     *   diagnostics; not used for classification.
     */
    constructor(
        kind: ErrorKind | "Unknown" | "Transport",
        message?: string,
        cause?: unknown
    ) {
        super(message);
        this.name = "IpcError";
        this.kind = kind;
        this.cause = cause;

        // Required when subclassing a built-in like `Error` and compiling to
        // ES5: the `super()` call resets the prototype to `Error.prototype`,
        // so without this line `instanceof IpcError` would be `false`.
        // (`super(message)` sets `message`; this line restores the chain.)
        Object.setPrototypeOf(this, IpcError.prototype);
    }

    /**
     * Tests whether this error belongs to the given category.
     *
     * Equivalent to `err.kind === kind`, but reads more clearly in conditionals
     * and makes the `kind` field an implementation detail rather than
     * something callers compare against directly.
     *
     * @param kind - Category to test against.
     * @returns `true` when {@link IpcError.kind} equals `kind`.
     *
     * @example
     * ```ts
     * try {
     *   await configApi.set(cfg);
     * } catch (e) {
     *   if (e instanceof IpcError && e.is("Forbidden")) {
     *     // handle permission failure
     *   }
     * }
     * ```
     */
    is(kind: ErrorKind | "Unknown" | "Transport"): boolean {
        return this.kind === kind;
    }
}

/**
 * Type guard for the structured error shape the backend emits.
 *
 * The backend serializes `AppError` as `{ kind: string, message?: string }`
 * (see `error.rs`). This guard checks only for the `kind` field being a
 * string, because that is the one piece required to classify the error; the
 * `message` field is optional and is handled separately in
 * {@link normalizeError}.
 *
 * The guard is intentionally loose: it accepts any string `kind`, including
 * values that are not members of {@link ErrorKind}. That is necessary because
 * the frontend may be newer or older than the backend, and a previously
 * unknown kind should still be normalized (and surfaced) rather than silently
 * downgraded to `"Unknown"`.
 *
 * @param v - Value to check.
 * @returns `true` when `v` is a non-null object with a string `kind` field.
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
 * Central normalization point so callers never have to deal with the variety
 * of values that can arrive over IPC. The classification, in priority order:
 *
 * 1. **Already an `IpcError`** — returned as-is (idempotent; calling this
 *    twice is safe and inexpensive).
 * 2. **Structured backend error** (`{ kind, message? }`) — becomes an
 *    `IpcError` with the backend's `kind`. If `message` is missing, a
 *    per-kind fallback from {@link FALLBACK_MESSAGE} is used, then a generic
 *    `"Uncategorized error: <kind>"`.
 * 3. **String** — becomes `"Unknown"` with the string as the message.
 * 4. **Plain `Error`** — becomes `"Unknown"` with `error.message`.
 * 5. **Object with a string `message`** — becomes `"Transport"`. This is the
 *    shape Tauri uses when `invoke` itself fails (command not registered,
 *    serialization error, window destroyed, …), which is distinct from a
 *    command *reporting* an error.
 * 6. **Other objects** — serialized with `JSON.stringify` into an `"Unknown"`
 *    error. If serialization throws (circular references), falls through.
 * 7. **Anything else** (`null`, `undefined`, numbers, symbols, …) — becomes
 *    an `"Unknown"` error with `String(raw)` as the message.
 *
 * The original value is always preserved as {@link IpcError.cause}.
 *
 * @param raw - Value to normalize. May be anything a `try`/`catch`, a promise
 *   rejection, or the IPC layer can produce.
 * @returns An {@link IpcError} whose `kind` and `message` are suitable for
 *   branching and display.
 *
 * @example
 * ```ts
 * try {
 *   await configApi.set(cfg);
 * } catch (e) {
 *   const err = normalizeError(e);
 *   if (err.is("Validation")) showFormError(err.message);
 *   else showToast(err.message);
 * }
 * ```
 */
export function normalizeError(raw: unknown): IpcError {
    // Idempotent: already-normalized errors pass through untouched, so
    // re-wrapping (e.g., in `call` after a caller normalized first) is safe.
    if (raw instanceof IpcError) return raw;

    // Structured backend error: `{ kind, message? }` from an `AppError`.
    if (isAppErrorPayload(raw)) {
        // Cast: the guard only proves `kind` is a string. A kind not present
        // in `ErrorKind` (version skew) still flows through — the union type
        // is a compile-time convenience, not a runtime guarantee.
        const kind = raw.kind as ErrorKind;
        const message =
            // Prefer the backend-provided message…
            raw.message ??
            // …then a kind-specific fallback…
            FALLBACK_MESSAGE[kind] ??
            // …then a generic, still-informative default.
            `Uncategorized error: ${raw.kind}`;
        return new IpcError(kind, message, raw);
    }

    if (typeof raw === "string") return new IpcError("Unknown", raw, raw);
    if (raw instanceof Error) return new IpcError("Unknown", raw.message, raw);

    // Tauri throws either a string or a { message } object when invoke itself
    // fails. The `{ message }` shape is the transport-failure signal; a
    // string rejection is treated as `"Unknown"` above because it may come
    // from anywhere (including user code), whereas the object shape is what
    // the IPC layer actually produces.
    if (typeof raw === "object" && raw !== null) {
        const m = (raw as Record<string, unknown>).message;
        if (typeof m === "string") return new IpcError("Transport", m, raw);
        try {
            // No usable message: stringify the whole object so at least
            // *something* is displayed. May throw on circular references.
            return new IpcError("Unknown", JSON.stringify(raw), raw);
        } catch {
            /* Circular references, etc., go below */
        }
    }

    // Last resort: stringify whatever is left (`null`, `undefined`, numbers,
    // symbols, …). Never throws, always produces an `IpcError`.
    return new IpcError("Unknown", String(raw), raw);
}