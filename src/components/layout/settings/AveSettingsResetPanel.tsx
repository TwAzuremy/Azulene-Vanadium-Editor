import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { useConfirmDialog } from "@ui/confirm-dialog/useConfirmDialog.tsx";
import {
    currentPageResetPrompt,
    resetSettingsSection,
    type SettingsSection,
} from "@/features/settings/configSettings.ts";

type AveSettingsResetPanelProps = {
    /** Page whose configuration the shared row resets (a settings tab id). */
    section: SettingsSection;
    /** i18n key of the row's description, naming what this page resets. */
    descriptionKey: string;
    /** Extra reset rows rendered after this page's row (General's global reset). */
    children?: ReactNode;
};

/**
 * The "Reset" panel shared by the settings pages: one row that restores only the
 * current page's defaults.
 *
 * Each page keeps its own confirmation host (`useConfirmDialog`), because the
 * settings card is itself a singleton dialog: the global `confirmDialog()` would
 * replace it instead of stacking over it.
 *
 * Pages with a wider reset (General resets the whole configuration) pass that
 * row through `children`, so the shared row and page-specific rows cannot drift
 * apart.
 */
function AveSettingsResetPanel({ section, descriptionKey, children }: AveSettingsResetPanelProps) {
    const { t } = useTranslation();
    const { confirm, element: confirmLayer } = useConfirmDialog();

    async function resetCurrentPage(): Promise<void> {
        if (!(await confirm(currentPageResetPrompt(t)))) return;
        await resetSettingsSection(section);
    }

    return (
        <>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.reset.heading"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.reset.current"} />}
                    subheading={<AveText tKey={descriptionKey} />}
                    control={
                        <AveButton
                            className={"reset-button"}
                            icon={<AveIcon name={"reset"} size={"small"} />}
                            text={<AveText tKey={"ave.settings.reset.action"} />}
                            variant={"primary"}
                            onClick={() => void resetCurrentPage()}
                        />
                    }
                />
                {children}
            </AveSettingsPanel>

            {/*
             * Portalled overlay, kept outside the panel: `AveSettingsPanel`
             * asserts that every child is an `AveSettingsOption`, and the
             * dialog is not one. The page stays open underneath.
             */}
            {confirmLayer}
        </>
    );
}

export default AveSettingsResetPanel;
