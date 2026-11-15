import "./ave-content.scss";
import AveTabBar from "@/components/common/tab-bar/AveTabBar.tsx";

/**
 * Main editor area: the tab bar and the active document pane. The pane is
 * empty until CodeMirror 6 is added.
 */
function AveContent() {
    return (
        <main className={"ave-content"}>
            <AveTabBar />
        </main>
    );
}

export default AveContent;
