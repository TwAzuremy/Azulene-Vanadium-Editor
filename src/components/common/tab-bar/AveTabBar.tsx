import "./ave-tab-bar.scss";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveDivider from "@ui/divider/AveDivider.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveScrollContainer from "@ui/scroll/AveScrollContainer.tsx";
import AveTabItem from "./AveTabItem.tsx";
import { useTabStore } from "@/stores/tab.ts";

function AveTabBar() {
    const tabs = useTabStore((state) => state.tabs);
    const activeTabId = useTabStore((state) => state.activeTabId);
    const activateTab = useTabStore((state) => state.activateTab);
    const closeTab = useTabStore((state) => state.closeTab);

    return (
        <div className="ave-tab-bar">
            <AveButton icon={<AveIcon name={"left"} />} disabled={true} />
            <AveScrollContainer className={"ave-tab__list"} vertical={false}>
                {tabs.map((tab) => (
                    <AveTabItem
                        key={tab.id}
                        name={tab.name}
                        active={tab.id === activeTabId}
                        onSelect={() => activateTab(tab.id)}
                        onClose={() => closeTab(tab.id)}
                    />
                ))}
            </AveScrollContainer>
            <AveButton icon={<AveIcon name={"right"} />} disabled={true} />
            <AveDivider direction={"vertical"} />
            <AveTooltip tip={<AveText tKey={"content.outline"} />} placement={"bottom"}>
                <AveButton icon={<AveIcon name={"outline"} size={"small"} />} size={"small"} />
            </AveTooltip>
        </div>
    );
}

export default AveTabBar;
