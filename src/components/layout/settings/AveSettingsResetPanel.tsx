import { useTranslation } from "react-i18next";
import { useState, type ReactNode } from "react";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveInlineConfirm from "@ui/inline-confirm/AveInlineConfirm.tsx";
import { resetSettingsSection, type SettingsSection } from "@/features/settings/configSettings.ts";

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
 * Pages with a wider reset (General resets the whole configuration) pass that
 * row through `children`, so the shared row and page-specific rows cannot drift
 * apart.
 */
function AveSettingsResetPanel({ section, descriptionKey, children }: AveSettingsResetPanelProps) {
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState(false);

    async function resetCurrentPage(): Promise<void> {
        await resetSettingsSection(section);
        setConfirming(false);
    }

    return (
        <>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.reset.heading"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.reset.current"} />}
                    subheading={<AveText tKey={descriptionKey} />}
                    control={
                        confirming ? (
                            <></>
                        ) : (
                            <AveButton
                                className={"reset-button"}
                                icon={<AveIcon name={"reset"} size={"small"} />}
                                text={<AveText tKey={"ave.settings.reset.action"} />}
                                variant={"primary"}
                                onClick={() => setConfirming(true)}
                            />
                        )
                    }
                    expanded={confirming}
                >
                    <AveInlineConfirm
                        message={
                            <>
                                <strong>{t("ave.settings.reset.confirm-title")}</strong>{" "}
                                {t("ave.settings.reset.confirm-content")}
                            </>
                        }
                        confirmLabel={t("ave.settings.reset.action")}
                        cancelLabel={t("ave.dialog.cancel")}
                        danger
                        onConfirm={resetCurrentPage}
                        onCancel={() => setConfirming(false)}
                    />
                </AveSettingsOption>
                {children}
            </AveSettingsPanel>
        </>
    );
}

export default AveSettingsResetPanel;
