import AveDivider from "@ui/divider/AveDivider.tsx";
import { useCaretStore } from "@/stores/caret.ts";
import { useFileTabStore } from "@/stores/fileTab.ts";

/**
 * Caret readout for the footer.
 *
 * Only this component subscribes to the caret store, and its selector returns
 * the formatted string, so moving the caret re-renders one span instead of the
 * footer or the layout around it.
 */
function AveCursorPosition() {
    const activeTabId = useFileTabStore((state) => state.activeTabId);
    const position = useCaretStore((state) => {
        const caret = state.caret;
        return caret !== null && caret.path === activeTabId
            ? `${caret.line}:${caret.column}`
            : null;
    });

    if (position === null) return null;

    return (
        <>
            <AveDivider direction={"vertical"} />
            <span className={"cursor-position"}>{position}</span>
        </>
    );
}

export default AveCursorPosition;
