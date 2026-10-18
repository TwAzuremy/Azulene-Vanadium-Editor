import { listen, type UnlistenFn } from "@tauri-apps/api/event";

const registry = new Map<string, UnlistenFn[]>();

/**
 * 监听 Tauri 事件，并将取消监听函数登记到全局注册表。
 *
 * @param event 事件名称
 * @param cb 收到事件时使用事件负载调用的回调
 * @returns 用于取消本次监听的函数
 */
export async function on<T>(event: string, cb: (payload: T) => void) {
    const un = await listen<T>(event, (e) => cb(e.payload));
    registry.set(event, [...(registry.get(event) ?? []), un]);

    return un;
}

/** 取消所有已登记的事件监听，并清空注册表。 */
export function disposeAll() {
    registry.forEach(list => list.forEach((un) => un()));
    registry.clear();
}