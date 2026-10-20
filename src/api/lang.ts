import {call} from "@/ipc/client.ts";
import {commands} from "@/bindings.ts";

export const langApi = {
    get: (code: string) => call(() => commands.readLang(code))
}