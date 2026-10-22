import {call} from "@/ipc/client.ts";
import {AppConfig, commands, ConfigPatch} from "@/bindings.ts";

export const configApi = {
    /**
     * Fetches the current configuration.
     *
     * Returns a fresh snapshot of the backend's in-memory configuration. The
     * snapshot is a plain object — mutating it locally does **not** affect
     * the backend; call {@link configApi.set} or {@link configApi.update} to
     * persist a change.
     *
     * @returns A promise resolving to the current {@link AppConfig}.
     *
     * @example
     * ```ts
     * const cfg = await configApi.get();
     * ```
     */
    get: () => call(() => commands.getConfig()),

    /**
     * Replaces the entire configuration with `cfg`.
     *
     * Use this when you have a complete {@link AppConfig} to persist. Any
     * field not present in `cfg` is reset to whatever `cfg` contains — to
     * change only a subset of fields, use {@link configApi.update} instead.
     *
     * The change is written to disk **before** it is committed in memory on
     * the backend, so a rejection means nothing was persisted.
     *
     * @param cfg - The full configuration to persist.
     * @returns A promise that resolves once the change has been persisted and
     *   committed, or rejects if the write failed.
     *
     * @example
     * ```ts
     * const current = await configApi.get();
     * await configApi.set({...current, theme: "dark"});
     * ```
     */
    set: (cfg: AppConfig) => call(() => commands.setConfig(cfg)),

    /**
     * Applies a partial update on top of the current configuration.
     *
     * Fields present in `patch` overwrite the corresponding fields; omitted
     * fields (`undefined`) are left unchanged. This is the preferred way to
     * change one or a few settings without needing a full snapshot first.
     *
     * @param cfg - The fields to merge into the current configuration.
     * @returns A promise resolving to the merged {@link AppConfig} as
     *   persisted, or rejecting if the writing failed. On rejection, the
     *   previous configuration remains in effect.
     *
     * @example
     * ```ts
     * const next = await configApi.update({theme: "dark"});
     * ```
     */
    update: (cfg: ConfigPatch) => call(() => commands.updateConfig(cfg)),
}