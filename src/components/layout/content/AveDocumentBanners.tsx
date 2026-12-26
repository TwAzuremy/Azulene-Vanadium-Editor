import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import AveBanner, { type AveBannerAction, type AveBannerTone } from "@ui/banner/AveBanner.tsx";
import { useCloseGuardStore } from "@/stores/closeGuard.ts";
import {
    overwriteAndCloseDocument,
    overwriteDocument,
    reloadDocument,
    requestSave,
    saveAndCloseDocument,
} from "@features/editor/session.ts";
import type { DocMeta } from "@type/editor/doc.ts";
import { closeDocument } from "@features/editor/session.ts";
import { getCssVar } from "@lib/dom/css.ts";
import { stringToMilliseconds } from "@lib/convert/time.ts";

type AveDocumentBannersProps = {
    path: string;
    meta: DocMeta;
};

type DocumentBannerModel = {
    tone: AveBannerTone;
    role?: "status" | "alert";
    title?: ReactNode;
    message?: ReactNode;
    actions?: readonly AveBannerAction[];
};

/**
 * Keeps the last document banner mounted for one exit duration after the
 * document no longer needs it, and hands `open: false` to its collapse
 * transition. Entering is driven by AveBanner's own first-paint state.
 */
function useDocumentBannerPresence(model: DocumentBannerModel | null): {
    model: DocumentBannerModel | null;
    open: boolean;
} {
    const hasBanner = model !== null;
    const [mounted, setMounted] = useState(hasBanner);
    const lastModel = useRef<DocumentBannerModel | null>(model);

    if (model !== null) lastModel.current = model;

    useEffect(() => {
        if (hasBanner) {
            setMounted(true);
            return;
        }

        if (!mounted) return;

        const exitMs = stringToMilliseconds(getCssVar("--duration-overlay")) ?? 180;
        const timer = window.setTimeout(() => setMounted(false), exitMs + 24);

        return () => window.clearTimeout(timer);
    }, [hasBanner, mounted]);

    return {
        model: mounted ? (model ?? lastModel.current) : null,
        open: hasBanner,
    };
}

/**
 * Shows at most one non-modal strip for the active document. Background tabs
 * keep their own save state (and compact tab indicator) without competing for
 * the single banner slot; switching to them reveals their strip.
 */
function AveDocumentBanners({ path, meta }: AveDocumentBannersProps) {
    const { t } = useTranslation();
    const guarded = useCloseGuardStore((state) => state.paths.includes(path));
    const guardPaths = useCloseGuardStore((state) => state.paths);
    const batchRequest = useCloseGuardStore((state) => state.batch);
    const cancel = t("ave.confirm-dialog.cancel");
    const run = (operation: () => Promise<unknown>) => async (): Promise<void> => {
        await operation();
    };

    let model: DocumentBannerModel | null = null;

    if (guarded) {
        // A batch request is shown as one collective banner on its lead tab.
        // Switching to another guarded tab exposes that tab's own document
        // actions so conflicts and failures can be resolved one at a time.
        const batch = batchRequest && guardPaths.length > 1 && guardPaths[0] === path;
        if (batch) {
            const failed = meta.saveState === "failed" || meta.saveState === "conflict";
            model = {
                tone: failed ? "error" : "warning",
                role: failed ? "alert" : "status",
                title: t("ave.doc.close.title"),
                message: (
                    <span title={meta.error ?? undefined}>
                        {t("ave.doc.close.batch", { count: guardPaths.length })}
                    </span>
                ),
                actions: [
                    {
                        id: "discard-all-close",
                        label: t("ave.doc.close.discard-all"),
                        variant: "danger",
                        confirm: {
                            message: t("ave.doc.close.discard-all-confirm", {
                                count: guardPaths.length,
                            }),
                            confirmLabel: t("ave.doc.close.discard-all"),
                            cancelLabel: cancel,
                        },
                        onSelect: async () => {
                            for (const guardedPath of [...guardPaths]) {
                                await closeDocument(guardedPath, { force: true });
                            }
                        },
                    },
                    {
                        id: "cancel-all-close",
                        label: t("ave.doc.close.cancel"),
                        onSelect: () => useCloseGuardStore.getState().clear(),
                    },
                ],
            };
        } else {
            const message = t("ave.doc.close.content", { name: meta.name });

            const saveAction: AveBannerAction =
                meta.saveState === "conflict"
                    ? {
                          id: "overwrite-close",
                          label: t("ave.doc.close.overwrite"),
                          variant: "danger",
                          confirm: {
                              message: t("ave.save.conflict.overwrite-confirm"),
                              confirmLabel: t("ave.save.conflict.overwrite"),
                              cancelLabel: cancel,
                          },
                          onSelect: run(() => overwriteAndCloseDocument(path)),
                      }
                    : {
                          id: "save-close",
                          label: t("ave.doc.close.save"),
                          variant: "primary",
                          onSelect: run(() => saveAndCloseDocument(path)),
                      };

            model = {
                tone:
                    meta.saveState === "failed" || meta.saveState === "conflict"
                        ? "error"
                        : "warning",
                title: t("ave.doc.close.title"),
                message: message,
                actions: [
                    saveAction,
                    {
                        id: "discard-close",
                        label: t("ave.doc.close.discard"),
                        variant: "danger",
                        confirm: {
                            message: t("ave.doc.close.discard-confirm", { name: meta.name }),
                            confirmLabel: t("ave.doc.close.discard"),
                            cancelLabel: cancel,
                        },
                        onSelect: run(() => closeDocument(path, { force: true })),
                    },
                    {
                        id: "cancel-close",
                        label: t("ave.doc.close.cancel"),
                        onSelect: () => useCloseGuardStore.getState().remove(path),
                    },
                ],
            };
        }
    } else if (meta.saveState === "conflict") {
        model = {
            tone: "error",
            role: "alert",
            title: t("ave.save.conflict.title"),
            actions: [
                {
                    id: "reload",
                    label: t("ave.save.conflict.reload"),
                    variant: "primary",
                    onSelect: run(() => reloadDocument(path)),
                },
                {
                    id: "overwrite",
                    label: t("ave.save.conflict.overwrite"),
                    variant: "danger",
                    confirm: {
                        message: t("ave.save.conflict.overwrite-confirm"),
                        confirmLabel: t("ave.save.conflict.overwrite"),
                        cancelLabel: cancel,
                    },
                    onSelect: run(() => overwriteDocument(path)),
                },
            ],
        };
    } else if (meta.saveState === "failed") {
        model = {
            tone: "error",
            role: "alert",
            title: t("ave.save.failed.title"),
            message: (
                <span title={meta.error ?? undefined}>
                    {meta.error ?? t("ave.save.failed.hint")}
                </span>
            ),
            actions: [
                {
                    id: "retry-save",
                    label: t("ave.save.retry"),
                    variant: "primary",
                    onSelect: run(() => requestSave(path)),
                },
            ],
        };
    }

    const presence = useDocumentBannerPresence(model);
    if (presence.model === null) return null;

    return <AveBanner {...presence.model} open={presence.open} />;
}

export default AveDocumentBanners;
