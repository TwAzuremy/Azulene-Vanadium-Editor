import "./ave-sidebar.scss";
import { useTranslation } from "react-i18next";

const LOGO = `${ import.meta.env.BASE_URL }azulene.svg`;

function AveSidebar() {
    const { t } = useTranslation();

    return (
        <aside className={ "ave-sidebar" }>
            <header className={ "ave--title" }>
                <img className={"ave--title__logo"} src={ LOGO } alt="LOGO" draggable={false}/>
                <h2 className={ "ave--title__text" }>{ t("app.name") }</h2>
            </header>
        </aside>
    );
}

export default AveSidebar;