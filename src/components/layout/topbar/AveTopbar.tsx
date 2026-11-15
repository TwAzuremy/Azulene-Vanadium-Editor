import "./ave-topbar.scss";
import AveWindowControl from "@/components/common/window-control/AveWindowControl.tsx";

/**
 * Top bar: the draggable window region and the window controls.
 */
function AveTopbar() {
    return (
        <header className={"ave-topbar"}>
            <div className={"ave-flex-blank"} data-tauri-drag-region=""></div>
            <AveWindowControl />
        </header>
    );
}

export default AveTopbar;
