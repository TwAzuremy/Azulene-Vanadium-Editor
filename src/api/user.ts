import { commands } from "../bindings";
import { call } from "../ipc/client";

export const userApi = {
    greet: (name: string) => call(() => commands.greet(name)),
}