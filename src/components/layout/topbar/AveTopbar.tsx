import "./ave-topbar.scss";
import { useTranslation } from "react-i18next";
import WindowControl from "@/components/common/window_control/WindowControl.tsx";

function AveTopbar() {
    const { t } = useTranslation();

    return (
        <header className={ "ave-topbar" }>
            <p>{ t("app.name") }</p>
            <div className={"__flex--blank"} data-tauri-drag-region=""></div>
            <WindowControl />
        </header>
    );
}

export default AveTopbar;