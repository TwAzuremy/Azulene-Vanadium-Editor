import "./ave-content.scss";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import AveFileTabBar from "@/components/common/file-tab/AveFileTabBar.tsx";
import AveEditor from "@/components/ui/editor/AveEditor.tsx";
import AveScrollContainer from "@/components/ui/scroll/AveScrollContainer.tsx";
import AveDocumentBanners from "./AveDocumentBanners.tsx";
import LargeFileViewer from "@ui/editor/LargeFileViewer.tsx";
import { useFileTabStore } from "@/stores/fileTab.ts";
import { useDocStore } from "@/stores/doc.ts";
import {
    attachEditorHandle,
    focusActiveDocument,
    installExternalWatcher,
    noteEdit,
    reloadDocument,
    setActiveDocument,
} from "@features/editor/session.ts";
import EditorEmptyIll from "@illustrations/editor-empty.svg?react";
import NotOpenIll from "@illustrations/not-open.svg?react";
import AveButton from "@ui/button/AveButton.tsx";
import AveText from "@ui/text/AveText.tsx";

/**
 * Main editor area: tab bar, save banner and the editor pane.
 *
 * The active tab decides which document the session shows; the session — not
 * this component — owns text, cached editor states and saving. The pane stays
 * mounted across tab switches so one `EditorView` is reused.
 */
function AveContent() {
    const { t } = useTranslation();
    const activeTabId = useFileTabStore((state) => state.activeTabId);
    const activeTab = useFileTabStore(
        (state) => state.tabs.find((tab) => tab.id === state.activeTabId) ?? null,
    );
    const meta = useDocStore((state) => (activeTabId === null ? void 0 : state.docs[activeTabId]));

    useEffect(() => {
        setActiveDocument(activeTabId, activeTab?.name);
    }, [activeTabId, activeTab?.name]);

    useEffect(() => installExternalWatcher(), []);

    // The editor is `inert` until the document is ready, so a focus request
    // made while loading is dropped. Run it once more after the commit that
    // clears `inert` — this is what focuses a newly opened file.
    const ready = meta?.phase === "ready";

    useEffect(() => {
        if (ready) focusActiveDocument();
    }, [ready, activeTabId]);

    const failed = meta?.phase === "error";
    const large = meta?.mode === "large";

    return (
        <main className={"ave-content"}>
            <AveFileTabBar />
            {activeTab === null ? (
                <div className={"ave-content__empty"}>
                    <EditorEmptyIll className={"ave-content__empty-icon"} />
                    <p>{t("ave.content.empty")}</p>
                </div>
            ) : (
                <>
                    {meta !== void 0 && <AveDocumentBanners path={activeTab.path} meta={meta} />}
                    {failed ? (
                        <div className={"ave-content__empty"}>
                            <NotOpenIll className={"ave-content__empty-icon"} />
                            <p>{meta.error ?? t("ave.doc.error.unknown")}</p>
                            <AveButton
                                className={"ave-content__retry"}
                                onClick={() => void reloadDocument(activeTab.path)}
                                text={<AveText tKey={"ave.tab.retry"} />}
                                variant={"primary"}
                            />
                        </div>
                    ) : large ? (
                        <LargeFileViewer path={activeTab.path} size={meta.size} />
                    ) : (
                        <AveScrollContainer
                            className={"ave-content__editor-scroll"}
                            horizontal={false}
                            fade={true}
                        >
                            <div className={"ave-content__editor-wrap"}>
                                <AveEditor
                                    onChangeVersion={noteEdit}
                                    onReady={attachEditorHandle}
                                    aria-label={activeTab.name}
                                    inert={!ready}
                                />
                                {!ready && (
                                    <div className={"ave-content__loading"} aria-live={"polite"}>
                                        {t("ave.save.status.loading")}
                                    </div>
                                )}
                            </div>
                        </AveScrollContainer>
                    )}
                </>
            )}
        </main>
    );
}

export default AveContent;
