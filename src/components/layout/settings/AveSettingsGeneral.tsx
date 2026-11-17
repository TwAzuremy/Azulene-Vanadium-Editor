import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveDropdown from "@ui/dropdown/AveDropdown.tsx";

function AveSettingsGeneral() {
    return (
        <div className={"ave-settings__general"}>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.tab-bar.general.language"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.tab-bar.general.language.interface-language"}/>}
                    control={<AveDropdown />}
                />
            </AveSettingsPanel>
        </div>
    );
}

export default AveSettingsGeneral;
