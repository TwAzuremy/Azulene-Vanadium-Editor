import { call } from "@/ipc/client.ts";
import { commands } from "@/bindings.ts";

/**
 * Background-image storage commands.
 *
 * The dialog plugin hands the frontend a source path, but only the backend can
 * write into the user layer (next to `config.json`) — it owns the layered
 * filesystem and the extension whitelist. Both calls reject with
 * [`AppError`](../bindings.ts) like every other IPC command.
 */
export const backgroundApi = {
    /**
     * Copies `source` next to the configuration file and resolves with the
     * stored file name. The previous `background.*` image is replaced.
     */
    import: (source: string) => call(() => commands.importBackgroundImage(source)),

    /**
     * Deletes every stored `background.*` file. Idempotent: resolving only means
     * no image is left on disk, not that one existed.
     */
    remove: (file: string) => call(() => commands.removeBackgroundImage(file)),
};
