import "./ave-topbar.scss";
import { useTranslation } from "react-i18next";

function AveTopbar() {
    const { t } = useTranslation();

    return (
        <header className={ "ave-topbar" }>
            <p>{ t("app.name") }</p>
        </header>
    );
}

export default AveTopbar;