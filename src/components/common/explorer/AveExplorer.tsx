import "./ave-explorer.scss";
import AveTreeNode from "./AveTreeNode.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveInput from "@/components/ui/input/AveInput";
import { useTranslation } from "react-i18next";
import { InputEvent, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { basename } from "@tauri-apps/api/path";
import { fsApi } from "@/api/fs";
import type { FileEntry } from "@/types/explorer/fs.ts";
import { log } from "@/log/log.ts";

type Workspace = {
    path: string;
    name: string;
    entries: FileEntry[];
};

const AveExplorer = () => {
    const { t } = useTranslation();
    const [workspace, setWorkspace] = useState<Workspace | null>(null);

    // TODO: Test debounce and the operation during Pinyin input.
    function onInput(e: InputEvent<HTMLInputElement>) {
        const el: HTMLInputElement = e.currentTarget;

        console.log("onInput: ", el.value);
    }

    async function getWorkspaceFileList() {
        try {
            const selected = await open({
                directory: true,
                multiple: false,
            });

            // `null` means the dialog was cancelled: keep the current workspace.
            if (selected === null) return;

            const name = (await basename(selected)) || selected;
            const entries = await fsApi.list(selected);

            // Commit name and entries together, so a failed listing never leaves
            // the header pointing at a workspace whose files are not shown.
            setWorkspace({ path: selected, name, entries });
        } catch (error) {
            log.error("Failed to load the workspace: ", error);
        }
    }

    return (
        <div className={"ave-explorer"}>
            <header className={"ave-explorer__header"}>
                <div className={"ave-explorer__workspace"} onClick={getWorkspaceFileList}>
                    <AveIcon name={"workspace"} size={"small"} />
                    <span className={"ave-explorer__workspace--name"}>
                        {workspace?.name ?? t("explorer.workspace")}
                    </span>
                </div>
                <AveTooltip tip={<AveText tKey={"explorer.open-on-disk"} />} placement={"bottom"}>
                    <AveButton
                        icon={<AveIcon name={"hard-drive"} size={"small"} />}
                        size={"small"}
                        disabled={!workspace}
                    />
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
            <div className="file-list">
                {workspace?.entries.map((entry) => (
                    <AveTreeNode key={entry.path} node={entry} />
                ))}
            </div>
        </div>
    );
};

export default AveExplorer;
