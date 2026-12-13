import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";
import type { EverythingStatus } from "@/bindings.ts";

/**
 * Everything availability API.
 *
 * The probe runs in Rust and never searches: it checks the client process, its
 * IPC window and the SDK status, reusing a two-second cache. `force` bypasses
 * that cache for an explicit refresh.
 */
export const everythingApi = {
    status: (force = false): Promise<EverythingStatus> =>
        call(() => commands.everythingStatus(force)),
};
