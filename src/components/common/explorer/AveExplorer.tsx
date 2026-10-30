import "./ave-explorer.scss";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveInput from "@/components/ui/input/AveInput";
import { useTranslation } from "react-i18next";
import { InputEvent } from "react";

const AveExplorer = () => {
    const { t } = useTranslation();

    // TODO: Test debounce and the operation during Pinyin input.
    function onInput(e: InputEvent<HTMLInputElement>) {
        const el: HTMLInputElement = e.currentTarget;

        console.log("onInput: ", el.value);
    }

    return (
        <div className={"ave-explorer"}>
            <header className={"ave-explorer__header"}>
                <div className={"ave-explorer__workspace"}>
                    <AveIcon name={"workspace"} size={"small"} />
                    <span className={"ave-explorer__workspace--name"}>
                        {t("explorer.workspace")}
                    </span>
                </div>
                <AveTooltip tip={<AveText tKey={"explorer.open-on-disk"} />} placement={"bottom"}>
                    <AveButton icon={<AveIcon name={"hard-drive"} size={"small"} />} size={"small"} />
                </AveTooltip>
                <AveDivider direction={"vertical"} />
                <AveTooltip tip={<AveText tKey={"explorer.history"} />} placement={"bottom"}>
                    <AveButton icon={<AveIcon name={"history"} size={"small"} />} size={"small"} />
                </AveTooltip>
            </header>
            <AveInput
                size={"small"}
                icon={<AveIcon name={"search"} size={"small"} />}
                placeholder={t("placeholder.search")}
                onInput={onInput}
            />
            <AveDivider />
            <div className="files-list">

            </div>
        </div>
    );
}

export default AveExplorer;