import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";

type AveTabItemProps = {
    /** File name shown in the tab. */
    name: string;

    /** Whether this tab is the active one; rendered as `data-active`. */
    active?: boolean;

    /** Selects the tab; the active state itself is owned by the caller. */
    onSelect?: () => void;

    /** Closes the tab; the close button never selects it. */
    onClose?: () => void;
};

/**
 * One file tab of {@link AveTabBar}.
 *
 * The active state is a `data-active` attribute rather than a class: `"false"`
 * is a truthy string under CSS attribute selectors, so it must be written for
 * both states and never compared as a boolean.
 *
 * Selecting is left to the caller (`onSelect`), because which tab is active is
 * list-wide state owned by {@link AveTabBar}.
 */
function AveTabItem({ name, active = false, onSelect, onClose }: AveTabItemProps) {
    return (
        <div className={"ave-tab__list--item"} data-active={String(active)} onClick={onSelect}>
            <AveIcon name={"file"} size={"small"} />
            <span className={"file-name"}>{name}</span>
            <AveButton
                icon={<AveIcon name={"close"} size={"small"} />}
                size={"small"}
                onClick={(event) => {
                    // The close button must not bubble into the row and select
                    // the tab it is closing.
                    event.stopPropagation();
                    onClose?.();
                }}
            />
        </div>
    );
}

export default AveTabItem;
