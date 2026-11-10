import AveContextMenuItem from "@ui/context-menu/AveContextMenuItem.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveContextSubMenu from "@ui/context-menu/AveContextSubMenu.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";

function FileMenu() {
    return (
        <div className={"ave-context-menu__file"}>
            <AveContextSubMenu text={<AveText tKey={"context-menu.file.new"} />}>
                <AveContextMenuItem
                    icon={<AveIcon name={"file"} size={"small"} />}
                    text={<AveText tKey={"context-menu.file.new.file"} />}
                />
                <AveContextMenuItem
                    icon={<AveIcon name={"folder-close"} size={"small"} />}
                    text={<AveText tKey={"context-menu.file.new.folder"} />}
                />
            </AveContextSubMenu>
            <AveDivider />
            <AveContextMenuItem
                icon={<AveIcon name={"cut"} size={"small"} />}
                text={<AveText tKey={"context-menu.file.cut"} />}
            />
            <AveContextMenuItem
                icon={<AveIcon name={"copy"} size={"small"} />}
                text={<AveText tKey={"context-menu.file.copy"} />}
            />
            <AveContextMenuItem
                text={<AveText tKey={"context-menu.file.copy-path"} />}
            />
            <AveContextMenuItem
                icon={<AveIcon name={"paste"} size={"small"} />}
                text={<AveText tKey={"context-menu.file.paste"} />}
            />
        </div>
    );
}

export default FileMenu;