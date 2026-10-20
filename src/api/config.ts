import {call} from "@/ipc/client.ts";
import {AppConfig, commands, ConfigPatch} from "@/bindings.ts";

export const configApi = {
    get: () => call(() => commands.getConfig()),
    set: (cfg: AppConfig) => call(() => commands.setConfig(cfg)),
    update: (cfg: ConfigPatch) => call(() => commands.updateConfig(cfg)),
}