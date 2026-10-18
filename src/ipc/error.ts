import { AppError } from "../bindings";

export type ErrorKind = AppError extends { kind: infer K } ? K : never;

// 兜底文案
const FALLBACK_MESSAGE: Partial<Record<ErrorKind, string>> = {
    Forbidden: "You do not have permission to perform this action."
}

/**
 * 规范化后的错误。跨 IPC 的错误对象会被反序列化成普通对象，
 * 丢失原型链，所以不要对原始值用 instanceof，统一转成这个类。
 */
export class IpcError extends Error {
    readonly kind: ErrorKind | "Unknown" | "Transport";
    override readonly cause?: unknown;

    /**
     * 创建带有错误分类及原始错误原因的 IPC 错误。
     *
     * @param kind 错误分类
     * @param message 面向调用方的错误说明
     * @param cause 导致此错误的原始值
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
     * 判断错误是否属于指定分类。
     *
     * @param kind 要匹配的错误分类
     * @returns 当前错误的分类与指定分类相同时为 `true`
     */
    is(kind: ErrorKind | "Unknown" | "Transport"): boolean {
        return this.kind === kind;
    }
}

/**
 * 判断值是否为包含字符串 `kind` 字段的应用错误负载。
 *
 * @param v 要检查的值
 * @returns 值符合应用错误负载的基本结构时为 `true`
 */
function isAppErrorPayload(v: unknown): v is { kind: string; message?: string } {
    return (
        typeof v === "object" &&
        v !== null &&
        typeof (v as Record<string, unknown>).kind === "string"
    );
}

/**
 * 把任意值收敛成 IpcError。覆盖：
 * - 已是 IpcError（幂等）
 * - command 返回的结构化 AppError
 * - IPC 层本身抛错（命令不存在、窗口销毁、序列化失败）→ Transport
 * - 字符串 / Error / null / 未知对象 → Unknown
 *
 * @param raw 要规范化的错误值
 * @returns 可按分类处理的 IPC 错误
 */
export function normalizeError(raw: unknown): IpcError {
    if (raw instanceof IpcError) return raw;

    if (isAppErrorPayload(raw)) {
        const kind = raw.kind as ErrorKind;
        const message =
            raw.message ?? FALLBACK_MESSAGE[kind] ?? `未分类错误：${raw.kind}`;
        return new IpcError(kind, message, raw);
    }

    if (typeof raw === "string") return new IpcError("Unknown", raw, raw);
    if (raw instanceof Error) return new IpcError("Unknown", raw.message, raw);

    // Tauri 在 invoke 本身失败时抛的是字符串或 { message } 对象
    if (typeof raw === "object" && raw !== null) {
        const m = (raw as Record<string, unknown>).message;
        if (typeof m === "string") return new IpcError("Transport", m, raw);
        try {
            return new IpcError("Unknown", JSON.stringify(raw), raw);
        } catch {
            /* 循环引用等，落到下面 */
        }
    }

    return new IpcError("Unknown", String(raw), raw);
}