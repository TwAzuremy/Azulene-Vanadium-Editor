import { debug, info, warn, error } from "@tauri-apps/plugin-log";

const isDev = import.meta.env.DEV;

/** Signature of a `@tauri-apps/plugin-log` level writer. */
type Writer = (message: string) => Promise<void>;

/**
 * Circular-reference-aware `JSON.stringify` replacer.
 *
 * Only objects on the **current ancestor path** are flagged `[Circular]`, so
 * siblings sharing a reference are serialized in full rather than misreported
 * as a cycle. Also covers what `JSON.stringify` cannot: `bigint` (throws by
 * default, emitted as `${value}n`) and a nested `Error` (no enumerable own
 * props, would become `{}` — reduced to `Name: message`). A top-level `Error`
 * goes through {@link safeStringify} instead, avoiding the JSON quotes.
 */
function getCircularReplacer() {
    const ancestors: unknown[] = [];

    return function (this: unknown, _key: string, value: unknown): unknown {
        if (typeof value === "bigint") return `${value}n`;
        if (value instanceof Error) return `${value.name}: ${value.message}`;
        if (typeof value !== "object" || value === null) return value;

        // `this` is the object holding `value`; unwind the ancestor path back
        // to it, so only the current branch is kept for the cycle test.
        while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
            ancestors.pop();
        }
        if (ancestors.includes(value)) return "[Circular]";

        ancestors.push(value);
        return value;
    };
}

/**
 * Renders an `Error` as one line: `Name: message` plus its custom own properties as JSON.
 *
 * `name` / `message` / `stack` are non-enumerable, so `Object.entries` yields only the
 * fields a subclass added — exactly the interesting ones (`IpcError.kind`).
 */
function describeError(e: Error): string {
    // A subclass may assign `name` (making it enumerable); skip the two covered by `base`.
    const extras: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(e)) {
        if (key === "name" || key === "message") continue;
        extras[key] = value;
    }
    // `new Error(msg, { cause })` defines `cause` as *non*-enumerable, so it
    // would be missed by `Object.entries`; carry it over explicitly.
    if (e.cause !== undefined && !("cause" in extras)) extras.cause = e.cause;

    const base = `${e.name}: ${e.message}`;

    return Object.keys(extras).length > 0 ? `${base} ${safeStringify(extras)}` : base;
}

/**
 * Serializes any value into a single-line string without throwing.
 *
 * Strings are returned verbatim so multi-argument messages read naturally; an
 * `Error` never expands its multi-line `stack`, because the backend log format
 * is one record per line. Everything else goes through `JSON.stringify` +
 * {@link getCircularReplacer}, falling back to `toString`.
 *
 * Lossy by design: `Map` / `Set` serialize as `{}`, and `undefined` (or a
 * `symbol`) becomes its string form.
 */
function safeStringify(value: unknown): string {
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value === "bigint") return `${value}n`;
    if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;

    try {
        if (value instanceof Error) return describeError(value);

        return JSON.stringify(value, getCircularReplacer()) ?? String(value);
    } catch {
        try {
            return Object.prototype.toString.call(value);
        } catch {
            return "[Unserializable]";
        }
    }
}

/** Serializes each argument and joins them with a single space. */
function format(args: unknown[]): string {
    return args.map((a) => safeStringify(a)).join(" ");
}

/**
 * Submits one log record, swallowing failures: logging must never affect
 * business logic. `console.error` on purpose — `log.error` here would recurse.
 */
function emit(write: Writer, args: unknown[]): void {
    write(format(args)).catch((e) => console.error("[log] failed", e));
}

/**
 * Unified application logger.
 *
 * Every method synchronously returns `void` and accepts any number of `unknown`
 * arguments, serialized by {@link safeStringify} and joined with spaces — log
 * `Error`s and `bigint`s directly. Records are forwarded to
 * `@tauri-apps/plugin-log` (Rust side: `tauri_plugin_log`, plus the matching
 * capability).
 *
 * `debug` is compiled out of production (no formatting, no IPC); the other
 * levels are always active.
 */
export const log = {
    debug: (...args: unknown[]): void => {
        if (isDev) emit(debug, args);
    },

    info: (...args: unknown[]): void => emit(info, args),

    warn: (...args: unknown[]): void => emit(warn, args),

    error: (...args: unknown[]): void => emit(error, args),
};
