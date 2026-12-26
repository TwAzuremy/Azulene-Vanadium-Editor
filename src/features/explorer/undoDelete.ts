import i18n from "i18next";
import { fsApi } from "@/api/fs.ts";
import { log } from "@/log/log.ts";
import { notification } from "@/stores/notification.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import { parentFolder } from "@features/explorer/pathUtils.ts";

/** Prevents a rapid double press from issuing overlapping undo requests. */
let undoing = false;

/** Removes the Windows verbatim prefix from a path coming from the shell API. */
function plainPath(path: string): string {
    if (path.startsWith("\\\\?\\UNC\\")) return `\\\\${path.slice(8)}`;
    if (path.startsWith("\\\\?\\")) return path.slice(4);
    return path;
}

/**
 * Restores the latest entry deleted through the explorer in the current
 * workspace. The backend keeps one slot per workspace and never crosses them.
 */
export async function undoLastDeletion(): Promise<void> {
    if (undoing) return;

    const workspace = useWorkspaceStore.getState().workspace;
    if (workspace === null) return;

    undoing = true;
    try {
        const restored = await fsApi.undoLastDeletion(workspace.path);

        // Nothing to undo is a normal result (for example the slot was already
        // consumed by an earlier press). It should not produce an error toast.
        if (restored === null) return;

        const path = plainPath(restored);
        window.dispatchEvent(
            new CustomEvent("ave:files-changed", {
                detail: { folders: [parentFolder(path)] },
            }),
        );
        notification.success(
            i18n.t("ave.notification.undo.restored", {
                name: path.split(/[\\/]/).at(-1) ?? path,
            }),
        );
    } catch (error) {
        log.error("Failed to undo the last deletion:", error);
        notification.error(i18n.t("ave.notification.undo.failed"));
    } finally {
        undoing = false;
    }
}
