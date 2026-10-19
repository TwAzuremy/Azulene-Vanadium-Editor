import { AppError } from "../bindings";

export type ErrorKind = AppError extends { kind: infer K } ? K : never;

const FALLBACK_MESSAGE: Partial<Record<ErrorKind, string>> = {
    Forbidden: "You do not have permission to perform this action."
}

/**
 * Normalized errors.
 * Error objects across IPC will be deserialized into plain objects, losing their prototype chain,
 * so don't use instanceof on the original values—convert them all to this class.
 */
export class IpcError extends Error {
    readonly kind: ErrorKind | "Unknown" | "Transport";
    override readonly cause?: unknown;

    /**
     * Create IPC errors with error categories and original error causes.
     *
     * @param kind Error Classification
     * @param message Error description for callers
     * @param cause The original value that caused this error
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

        Object.setPrototypeOf(this, IpcError.prototype);
    }

    /**
     * Determine whether the error belongs to the specified category.
     *
     * @param kind Error category to match
     * @returns It's `true` when the current error's category matches the specified category.
     */
    is(kind: ErrorKind | "Unknown" | "Transport"): boolean {
        return this.kind === kind;
    }
}

/**
 * Check if the value is an application error payload that includes the string `kind` field.
 *
 * @param v Value to check
 * @returns Returns `true` when the value matches the basic structure of an application error payload
 */
function isAppErrorPayload(v: unknown): v is { kind: string; message?: string } {
    return (
        typeof v === "object" &&
        v !== null &&
        typeof (v as Record<string, unknown>).kind === "string"
    );
}

/**
 * Converge any value into IpcError. Overrides:
 * - It's already an IpcError (idempotent)
 * - The structured AppError returned by the command
 * - IPC layer itself throws an error (command doesn't exist, window destroyed, serialization failed) → Transport
 * - String / Error / null / Unknown object → Unknown
 *
 * @param raw Error value that needs to be standardized
 * @returns IPC errors that can be handled by category
 */
export function normalizeError(raw: unknown): IpcError {
    if (raw instanceof IpcError) return raw;

    if (isAppErrorPayload(raw)) {
        const kind = raw.kind as ErrorKind;
        const message =
            raw.message ?? FALLBACK_MESSAGE[kind] ?? `Uncategorized error: ${raw.kind}`;
        return new IpcError(kind, message, raw);
    }

    if (typeof raw === "string") return new IpcError("Unknown", raw, raw);
    if (raw instanceof Error) return new IpcError("Unknown", raw.message, raw);

    // Tauri throws either a string or a { message } object when invoke itself fails
    if (typeof raw === "object" && raw !== null) {
        const m = (raw as Record<string, unknown>).message;
        if (typeof m === "string") return new IpcError("Transport", m, raw);
        try {
            return new IpcError("Unknown", JSON.stringify(raw), raw);
        } catch {
            /* Circular references, etc., go below */
        }
    }

    return new IpcError("Unknown", String(raw), raw);
}