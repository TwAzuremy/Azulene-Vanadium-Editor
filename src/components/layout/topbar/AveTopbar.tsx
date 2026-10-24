import "./ave-topbar.scss";
import WindowControl from "@/components/common/window_control/WindowControl.tsx";

function AveTopbar() {
    return (
        <header className={ "ave-topbar" }>
            <div className={"__flex--blank"} data-tauri-drag-region=""></div>
            <WindowControl />
        </header>
    );
}

export default AveTopbar;