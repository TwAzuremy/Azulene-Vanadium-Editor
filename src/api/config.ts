import {call} from "@/ipc/client.ts";
import {commands} from "@/bindings.ts";

export const configApi = {
    get: () => call(() => commands.getConfig()),
}