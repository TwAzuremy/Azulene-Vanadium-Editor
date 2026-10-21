import {debug, info, warn, error} from "@tauri-apps/plugin-log";

const isDev = import.meta.env.DEV;

/**
 * Unified application logger.
 *
 * All methods synchronously return `void`. Log messages are sent
 * asynchronously to the Tauri backend log plugin (the Rust side must register
 * `tauri_plugin_log` and configure the corresponding permissions).
 *
 * @example
 * ```TypeScript
 * import { log } from "@/log";
 *
 * log.debug("Visible only in development");
 * log.info("Application startup completed");
 * log.warn("Missing configuration item, falling back to default");
 * log.error("Failed to fetch user information");
 * ```
 */
export const log = {
    /**
     * Writes a `debug`-level log.
     *
     * **Only effective in development**: when `import.meta.env.DEV` is `false`,
     * this call is skipped entirely, producing no side effects or performance
     * overhead.
     *
     * @param {string} msg - The log message
     * @returns {void}
     */
    debug: (msg: string): void => {
        if (isDev) void debug(msg);
    },

    /**
     * Writes an `info`-level log.
     *
     * Used for normal business flows and key milestones. Also active in
     * production.
     *
     * @param {string} msg - The log message
     * @returns {void}
     */
    info: (msg: string): void => void info(msg),

    /**
     * Writes a `warn`-level log.
     *
     * Used for recoverable issues, deprecated API usage, fallback behavior, and
     * other situations that deserve attention but do not prevent operation.
     *
     * @param {string} msg - The log message
     * @returns {void}
     */
    warn: (msg: string): void => void warn(msg),

    /**
     * Writes an `error`-level log.
     *
     * Used for exceptions that make a feature unavailable. Note: this method
     * **only records the log**; it does not throw and does not interrupt
     * execution flow.
     *
     * @param {string} msg - The log message
     * @returns {void}
     */
    error: (msg: string): void => void error(msg),
};