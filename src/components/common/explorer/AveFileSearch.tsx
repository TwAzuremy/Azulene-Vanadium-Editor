import AveIcon from "@ui/icon/AveIcon.tsx";
import AveInput from "@ui/input/AveInput.tsx";
import { useTranslation } from "react-i18next";
import type { InputEvent } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveCheckbox from "@ui/checkbox/AveCheckbox.tsx";

function AveFileSearch() {
    const { t } = useTranslation();

    // TODO: Test debounce and the operation during Pinyin input.
    function onInput(e: InputEvent<HTMLInputElement>) {
        const el: HTMLInputElement = e.currentTarget;

        console.log("onInput: ", el.value);
    }

    return (
        <div className={"ave-explorer__search"}>
            <AveInput
                size={"small"}
                icon={<AveIcon name={"search"} size={"small"} />}
                placeholder={t("placeholder.search")}
                onInput={onInput}
            />
            <AvePopover placement={"right"} alignment={"start"}>
                <AvePopover.Content>
                    <AveTooltip tip={<AveText tKey={"search.config"} />} placement={"bottom"}>
                        <AveButton
                            icon={<AveIcon name={"sliders"} size={"small"} />}
                            size={"small"}
                        />
                    </AveTooltip>
                </AvePopover.Content>
                <AvePopover.Trigger>
                    <AveCheckbox.Group>
                        <AveCheckbox>
                            <AveText tKey={"search.config.case"} />
                        </AveCheckbox>
                        <AveCheckbox>
                            <AveText tKey={"search.config.word"} />
                        </AveCheckbox>
                        <AveCheckbox>
                            <AveText tKey={"search.config.regex"} />
                        </AveCheckbox>
                    </AveCheckbox.Group>
                </AvePopover.Trigger>
            </AvePopover>
        </div>
    );
}

export default AveFileSearch;