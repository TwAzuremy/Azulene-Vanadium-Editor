import "./ave-sidebar.scss";
import { useTranslation } from "react-i18next";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import React, { useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import AveButton from "@ui/button/AveButton.tsx";
import AveIconToggleButton from "@ui/button/AveIconToggleButton.tsx";

const LOGO = `${ import.meta.env.BASE_URL }azulene.svg`;

function AveSidebar() {
    const { t } = useTranslation();
    const [ version, setVersion ] = React.useState<string>("");

    useEffect(() => {
        getVersion().then(setVersion);
    }, []);

    return (
        <aside className={ "ave-sidebar" }>
            <header className={ "ave-title" }>
                <img className={ "ave-title__logo" } src={ LOGO } alt="LOGO" draggable={ false }/>
                <h2 className={ "ave-title__text" }>{ t("app.name") }</h2>
            </header>
            <div className={ "__flex--blank" }>
                {/* TODO: File Explorer */ }
            </div>
            <AveDivider/>
            <footer className={ "ave-sidebar__footer" }>
                <AveIcon className={ "version-icon" } name={ "version" } size={ "small" }/>
                <span className={ "ave-version" }>{ version }</span>
                <div className={ "__flex--blank" }></div>
                <AveIconToggleButton
                    size={ "small" }
                    icon={ <AveIcon name={ "moon" } size={ "small" }/> }
                    activeIcon={ <AveIcon name={ "sun" } size={ "small" }/> }
                />
                <AveButton
                    className={ "ave-button__settings" }
                    icon={ <AveIcon name={ "settings" } size={ "small" }/> }
                    variant={ "primary" }
                    size={ "small" }
                />
            </footer>
        </aside>
    );
}

export default AveSidebar;