import "./ave-settings.scss";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveText from "@ui/text/AveText.tsx";

type AveSettingsProps = {
    close: () => void;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * Settings dialog. Only the shell exists so far; the sections will live here.
 */
function AveSettings({ close }: AveSettingsProps) {
    return (
        <div className="ave-settings">
            <header className={"ave-settings__header"}>
                <h2 className={"ave-settings__title"}>
                    <AveIcon name={"settings"} />
                    <AveText tKey={"ave.settings.dialog.title"} canSelect={false} />
                </h2>
                <div className={"ave-flex-blank"}></div>
                <AveButton
                    className={"ave-settings__close"}
                    icon={<AveIcon name={"close"} />}
                    clickAnimate={"off"}
                    // Call through, do not hand `close` to the button itself:
                    // the handler would receive the click event, which becomes
                    // the dialog result and is then stringified by the debug
                    // logger while it resolves the caller's promise.
                    onClick={() => close()}
                />
            </header>
        </div>
    );
}

export default AveSettings;
