import "./ave-file-menu.scss";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import AveContextMenuItem from "@ui/context-menu/AveContextMenuItem.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveContextSubMenu from "@ui/context-menu/AveContextSubMenu.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import { clipboardApi } from "@/api/clipboard.ts";
import { fsApi } from "@/api/fs.ts";
import { useFileClipboardStore } from "@/stores/fileClipboard.ts";
import { useRenameStore } from "@/stores/rename.ts";
import { useCreateStore } from "@/stores/create.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { forgetDocumentTree, renameDocumentTree } from "@features/editor/session.ts";
import { useWorkspaceStore } from "@/stores/workspace.ts";
import { notification } from "@/stores/notification.ts";
import { log } from "@/log/log.ts";
import { isSamePath, parentFolder } from "@features/explorer/pathUtils.ts";
import { confirmDialog } from "@ui/confirm-dialog/confirmDialog.tsx";
import type { ClipboardFiles } from "@/types/explorer/fs.ts";

/**
 * Matches an absolute Windows drive path (`C:\…`, `C:/…`), a UNC share
 * (`\\server\share`) or a POSIX root (`/…`).
 */
const ABSOLUTE_PATH_PATTERN = /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/;

/**
 * Whether `value` looks like an absolute path.
 *
 * `data-key` normally holds the entry path, but the list's key function falls
 * back to a `row-<index>` placeholder for an index it cannot resolve. Treating
 * such a placeholder as a path would let cut / copy / paste target an entry
 * that does not exist, so anything that is not rooted is rejected here.
 */
function isAbsolutePath(value: string): boolean {
    return ABSOLUTE_PATH_PATTERN.test(value);
}

type AveFileMenuProps = {
    /** Deepest element under the pointer, as reported by the context-menu store. */
    target: Element;

    /** Dismisses the menu; every action closes it once the operation settles. */
    close: () => void;
};

/**
 * Context menu of the explorer's file list.
 *
 * The menu is generic — it is opened for the whole list and learns what was
 * right-clicked from `target`. A row carries its absolute path in `data-key`,
 * so `target.closest(".ave-file-list__row")` resolves both a row and the blank area
 * around rows: the former enables the per-entry actions, the latter only offers
 * a paste into the workspace root.
 *
 * Cut / copy / copy-path write the **system** clipboard, so entries can be
 * pasted in Explorer and entries copied there can be pasted here. Paste is the
 * mirror image: it reads the clipboard as late as possible (its contents can
 * change while the menu is open) and delegates the copy/move to the backend,
 * which also resolves the "paste beside a file" rule.
 */
function AveFileMenu({ target, close }: AveFileMenuProps) {
    const { t } = useTranslation();

    const workspacePath = useWorkspaceStore((state) => state.workspace?.path ?? null);
    const markCut = useFileClipboardStore((state) => state.markCut);
    const clearCut = useFileClipboardStore((state) => state.clearCut);
    const startRename = useRenameStore((state) => state.startRename);
    const startCreate = useCreateStore((state) => state.startCreate);
    const removeFileTabPath = useFileTabStore((state) => state.removePath);

    // `null` until the first read settles; the paste row stays disabled until
    // the clipboard is known to hold files.
    const [clipboard, setClipboard] = useState<ClipboardFiles | null>(null);

    // The row — not the clicked glyph — carries the path and tells files from
    // folders. `data-key` is the virtualizer's key: normally the entry path, but
    // a `row-<index>` placeholder when the index cannot be resolved.
    const row = target.closest<HTMLElement>(".ave-file-list__row");
    // A draft row for a creation that has not been committed yet: its `path` is
    // synthetic, so it must not offer entry actions.
    const isDraftRow = row?.classList.contains("ave-file-list__row--draft") ?? false;
    const key = row?.dataset.key ?? null;
    const path = key !== null && isAbsolutePath(key) && !isDraftRow ? key : null;
    const isFolder = row?.querySelector(".ave-tree-node__folder") !== null;

    useEffect(() => {
        let cancelled = false;

        void (async () => {
            try {
                const files = await clipboardApi.readFiles();

                if (cancelled) return;

                setClipboard(files);

                // The dimmed "cut" rows describe a clipboard that is gone:
                // copying elsewhere replaced the file list, and keeping the
                // marks would misreport a pending move.
                if (!files.cut) clearCut();
            } catch (error) {
                log.error("Failed to read the file clipboard:", error);

                if (cancelled) return;

                // A failed read is "nothing to paste", not a broken menu.
                setClipboard({ paths: [], cut: false });
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [clearCut]);

    const writeFiles = useCallback(
        async (cut: boolean) => {
            if (path === null) return;

            try {
                // One path today: the list has no multi-select yet. The
                // clipboard and the paste command already take a list, so
                // multi-select only needs to pass the whole selection here.
                await clipboardApi.writeFiles([path], cut);

                if (cut) {
                    markCut([path]);
                } else {
                    clearCut();
                }

                close();
            } catch (error) {
                log.error(`Failed to ${cut ? "cut" : "copy"} ${path}:`, error);
                notification.error(t("ave.notification.clipboard.write-failed"));
            }
        },
        [clearCut, close, markCut, path, t],
    );

    const copyPath = useCallback(async () => {
        if (path === null) return;

        try {
            await clipboardApi.writeText(path);
            // The clipboard now holds text, so a previous cut is no longer
            // pending a move.
            clearCut();
            close();
        } catch (error) {
            log.error("Failed to copy the path of", path, error);
            notification.error(t("ave.notification.clipboard.copy-path-failed"));
        }
    }, [clearCut, close, path, t]);

    const paste = useCallback(async () => {
        if (clipboard === null || clipboard.paths.length === 0) return;

        // Blank area: the workspace root. A right-clicked file is handled by the
        // backend as "paste into its parent folder", a folder as itself.
        const destination = path ?? workspacePath;

        if (destination === null) return;

        try {
            const result = await fsApi.paste(
                destination,
                path === null || isFolder,
                clipboard.paths,
                clipboard.cut,
            );

            // A consumed cut is cleared, exactly like Explorer does. A paste
            // that created nothing (e.g. into the same folder) leaves the
            // clipboard alone, so the user can still paste elsewhere.
            if (clipboard.cut && result.paths.length > 0) {
                // A cut moved the entries: any open document under them has to
                // follow, or autosave would keep writing to the old path.
                result.paths.forEach((next, index) => {
                    const from = clipboard.paths[index];

                    if (from !== undefined && !isSamePath(from, next)) {
                        renameDocumentTree(from, next);
                    }
                });

                clearCut();
                await clipboardApi.clear();
            }

            // The explorer re-lists the affected folders. A DOM event keeps the
            // menu independent of the explorer's component tree.
            window.dispatchEvent(
                new CustomEvent("ave:files-changed", { detail: { folders: result.folders } }),
            );

            close();
        } catch (error) {
            log.error("Failed to paste into", destination, error);
            notification.error(t("ave.notification.paste.failed"));
        }
    }, [clearCut, clipboard, close, isFolder, path, t, workspacePath]);

    /**
     * Starts naming a new entry inside the right-clicked location.
     *
     * A blank area targets the workspace root, a file targets its parent
     * folder, and a folder targets itself — the same rules as paste. The menu
     * closes first so its dismissal cannot steal the focus from the draft row's
     * input, which is added by the explorer.
     */
    const createEntry = useCallback(
        (kind: "file" | "folder") => {
            const destination =
                path === null ? workspacePath : isFolder ? path : parentFolder(path);

            if (destination === null) return;

            close();
            startCreate(destination, kind);
        },
        [close, isFolder, path, startCreate, workspacePath],
    );

    /**
     * Hands the entry to the tree's inline editor.
     *
     * The row, not the menu, owns the input: the menu reports the path and
     * closes immediately, so its own dismissal cannot race with focusing the
     * field.
     */
    const rename = useCallback(() => {
        if (path === null) return;

        startRename(path);
        close();
    }, [close, path, startRename]);

    /**
     * Asks before deleting: the entry goes to the recycle bin, but a misclick on
     * the menu must not move a folder out of the tree. The confirmation cannot be
     * dismissed with Escape, the mask or the X — only by choosing a button.
     */
    const remove = useCallback(async () => {
        if (path === null) return;

        const name = path.split(/[\\/]/).at(-1) ?? path;
        const deletingFolder = isFolder;

        // The menu must not hover over the tree while the dialog is up.
        close();

        const confirmed = await confirmDialog({
            title: t("ave.confirm-dialog.delete.title"),
            content: t(
                deletingFolder
                    ? "ave.confirm-dialog.delete.folder"
                    : "ave.confirm-dialog.delete.file",
                {
                    name,
                },
            ),
            icon: <AveIcon name={"clear"} />,
            highlight: "cancel",
            danger: "confirm",
            closable: false,
            confirmText: t("ave.context-menu.file.delete"),
        });

        if (!confirmed) return;

        try {
            await fsApi.remove(path);

            // A deleted entry cannot stay open in a tab, and a cut mark for it
            // would describe an entry that no longer exists.
            // The file is gone, so its buffer can only be dropped.
            forgetDocumentTree(path);
            removeFileTabPath(path);

            // The explorer caches folders by path; it listens for this event to
            // drop the deleted tree before refreshing the parent.
            window.dispatchEvent(
                new CustomEvent("ave:entry-removed", {
                    detail: { path },
                }),
            );

            if (useFileClipboardStore.getState().cutPaths.includes(path)) {
                clearCut();
            }

            window.dispatchEvent(
                new CustomEvent("ave:files-changed", {
                    detail: { folders: [parentFolder(path)] },
                }),
            );
        } catch (error) {
            log.error(`Failed to delete ${path}:`, error);
            notification.error(t("ave.notification.delete.failed"));
        }
    }, [clearCut, close, isFolder, path, removeFileTabPath, t]);

    const canUseEntry = path !== null;
    const canCreate = workspacePath !== null;
    const canPaste =
        clipboard !== null &&
        clipboard.paths.length > 0 &&
        (path !== null || workspacePath !== null);

    return (
        <div className={"ave-context-menu__file"}>
            <AveContextSubMenu text={<AveText tKey={"ave.context-menu.new.title"} />}>
                <AveContextMenuItem
                    icon={<AveIcon name={"file"} size={"small"} />}
                    text={<AveText tKey={"ave.context-menu.new.file"} />}
                    disabled={!canCreate}
                    onClick={() => {
                        createEntry("file");
                    }}
                />
                <AveContextMenuItem
                    icon={<AveIcon name={"folder-close"} size={"small"} />}
                    text={<AveText tKey={"ave.context-menu.new.folder"} />}
                    disabled={!canCreate}
                    onClick={() => {
                        createEntry("folder");
                    }}
                />
            </AveContextSubMenu>
            <AveDivider />
            <AveContextMenuItem
                icon={<AveIcon name={"cut"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.file.cut"} />}
                disabled={!canUseEntry}
                onClick={() => {
                    void writeFiles(true);
                }}
            />
            <AveContextMenuItem
                icon={<AveIcon name={"copy"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.file.copy"} />}
                disabled={!canUseEntry}
                onClick={() => {
                    void writeFiles(false);
                }}
            />
            <AveContextMenuItem
                text={<AveText tKey={"ave.context-menu.file.copy-path"} />}
                disabled={!canUseEntry}
                onClick={() => {
                    void copyPath();
                }}
            />
            <AveContextMenuItem
                icon={<AveIcon name={"paste"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.file.paste"} />}
                disabled={!canPaste}
                onClick={() => {
                    void paste();
                }}
            />
            <AveContextMenuItem
                icon={<AveIcon name={"edit"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.file.rename"} />}
                disabled={!canUseEntry}
                onClick={rename}
            />
            <AveContextMenuItem
                data-level={"danger"}
                icon={<AveIcon name={"clear"} size={"small"} />}
                text={<AveText tKey={"ave.context-menu.file.delete"} />}
                disabled={!canUseEntry}
                onClick={() => {
                    void remove();
                }}
            />
        </div>
    );
}

export default AveFileMenu;
