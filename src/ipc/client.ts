import { IpcError, normalizeError } from "./error";

/** IPC 调用选项；`silent` 当前不会改变错误处理行为。 */
type Options = { silent?: boolean };

/**
 * 执行 IPC 调用并返回成功结果；若调用失败或返回错误状态，则抛出规范化后的 IpcError。
 *
 * @param fn 执行 IPC 命令并返回带状态结果的函数
 * @param opts 调用选项
 * @returns IPC 命令返回的数据
 * @throws {IpcError} 命令返回错误，或 IPC 调用过程本身失败时
 */
export async function call<T>(
    fn: () => Promise<{ status: "ok"; data: T } | { status: "error"; error: unknown }>,
    opts: Options = {}
): Promise<T> {
    let res: Awaited<ReturnType<typeof fn>>;

    try {
        res = await fn();
    } catch (e) {
        const err = normalizeError(e);

        throw new IpcError("Transport", err.message, e);
    }

    if (res.status === "error") {
        const err = normalizeError(res.error);

        throw err;
    }

    return res.data;
}