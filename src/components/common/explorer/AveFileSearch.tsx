import AveIcon from "@ui/icon/AveIcon.tsx";
import AveInput from "@ui/input/AveInput.tsx";
import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import type { InputEvent } from "react";
import AveButton from "@ui/button/AveButton.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AvePopover from "@ui/popover/AvePopover.tsx";
import AveCheckbox, { type AveCheckboxValue } from "@ui/checkbox/AveCheckbox.tsx";
import {
    isSearchOption,
    readSearchOptions,
    saveSearchOptions,
    type SearchOption,
} from "./fileSearchOptions.ts";

function AveFileSearch() {
    const { t } = useTranslation();

    // Read lazily, like the workspace history: the popover must not open with
    // every toggle unchecked and correct itself one frame later.
    const [searchOptions, setSearchOptions] = useState<SearchOption[]>(readSearchOptions);

    // Mirror every change, so the toggles on screen are the toggles a reload gets.
    useEffect(() => {
        saveSearchOptions(searchOptions);
    }, [searchOptions]);

    // TODO: Test debounce and the operation during Pinyin input.
    function onInput(e: InputEvent<HTMLInputElement>) {
        const el: HTMLInputElement = e.currentTarget;

        console.log("onInput: ", el.value);
    }

    // The group emits plain values; keep only the toggles this build persists.
    function onOptionsChange(value: AveCheckboxValue[]) {
        setSearchOptions(value.filter(isSearchOption));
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
                    <AveTooltip tip={<AveText tKey={"search.options"} />} placement={"bottom"}>
                        <AveButton
                            icon={<AveIcon name={"sliders"} size={"small"} />}
                            size={"small"}
                        />
                    </AveTooltip>
                </AvePopover.Content>
                <AvePopover.Trigger>
                    <AveCheckbox.Group value={searchOptions} onChange={onOptionsChange}>
                        <AveCheckbox value={"case"}>
                            <AveText tKey={"search.options.case"} />
                        </AveCheckbox>
                        <AveCheckbox value={"word"}>
                            <AveText tKey={"search.options.word"} />
                        </AveCheckbox>
                        <AveCheckbox value={"regex"}>
                            <AveText tKey={"search.options.regex"} />
                        </AveCheckbox>
                    </AveCheckbox.Group>
                </AvePopover.Trigger>
            </AvePopover>
        </div>
    );
}

export default AveFileSearch;
