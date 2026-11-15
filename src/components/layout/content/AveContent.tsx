import "./ave-content.scss";
import AveTabBar from "@/components/common/tab-bar/AveTabBar.tsx";
import AveEditor from "@/components/ui/editor/AveEditor.tsx";
import AveScrollContainer from "@/components/ui/scroll/AveScrollContainer.tsx";

/**
 * Main editor area: the tab bar and the editor pane. The pane is a plain-text
 * CodeMirror instance, currently a placeholder that starts empty and is not yet
 * wired to the tab's document, so switching tabs keeps its content as is. The
 * editor is mounted inside the shared scroll container: the container owns the
 * viewport and the overlay scrollbar, while the editor grows with its document.
 */
function AveContent() {
    return (
        <main className={"ave-content"}>
            <AveTabBar />
            <AveScrollContainer className={"ave-content__editor-scroll"} horizontal={false}>
                <AveEditor />
            </AveScrollContainer>
        </main>
    );
}

export default AveContent;
