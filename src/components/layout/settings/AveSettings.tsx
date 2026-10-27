import "./ave-settings.scss";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";

type AveSettingsProps = {
    close: () => void;
} & React.HTMLAttributes<HTMLDivElement>;

function AveSettings(
    {
        close
    }: AveSettingsProps
) {
    return (
        <div className="ave-settings">
            <header className={ "ave-settings__header" }>
                <h2 className={ "ave-settings__header--text" }>
                    <AveIcon name={ "settings" } />
                    <AveText tKey={ "app.settings" } canSelect={ false } />
                </h2>
                <div className={ "__flex--blank" }></div>
                <AveButton
                    className={ "ave-settings__close" }
                    icon={ <AveIcon name={ "close" } /> }
                    clickAnimate={ "off" }
                    onClick={ close }
                />
            </header>
        </div>
    );
}

export default AveSettings;