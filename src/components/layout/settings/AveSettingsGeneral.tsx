import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsResetPanel from "@layout/settings/AveSettingsResetPanel.tsx";
import AveFontPreview from "@layout/settings/AveFontPreview.tsx";
import AveText from "@ui/text/AveText.tsx";
import AveDropdown, { type AveDropdownOption } from "@ui/dropdown/AveDropdown.tsx";
import AveSegmented from "@ui/segmented/AveSegmented.tsx";
import AveNumberInput from "@ui/input/AveNumberInput.tsx";
import AveInput from "@ui/input/AveInput.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveSwitch from "@ui/switch/AveSwitch.tsx";
import AveInlineConfirm from "@ui/inline-confirm/AveInlineConfirm.tsx";
import { DEFAULT_LANG, isLangCode, SUPPORTED_LANGS } from "@/i18n/langs.ts";
import { switchLang } from "@/i18n/index.ts";
import { useConfigStore } from "@/stores/config.ts";
import { notification } from "@/stores/notification.ts";
import { configApi } from "@api/config.ts";
import { applyTheme, resolveTheme } from "@/features/theme/theme.ts";
import { normalizeFontFamily } from "@/features/theme/fonts.ts";
import { saveConfig } from "@/features/settings/configSettings.ts";
import { useEverythingStatus } from "@/hooks/useEverythingStatus.ts";
import { isWindowsPlatform } from "@/lib/platform.ts";
import { pruneWorkspaceSessions } from "@/features/workspace/workspaceSession.ts";
import { log } from "@/log/log.ts";

/** Startup modes accepted by `AppConfig.startup_workspace`. */
type StartupWorkspace = "empty" | "last" | "path";

/** Fall back to the backend defaults while the configuration is missing. */
const DEFAULT_STARTUP_WORKSPACE: StartupWorkspace = "empty";
const DEFAULT_NOTIFICATION_SECONDS = 3;
const DEFAULT_HISTORY_LIMIT = 5;
/** Mirrors `--font-family-sans` in `src/styles/index.scss`. */
const DEFAULT_INTERFACE_FONT = "Poppins, Source Han Sans CN";

function isStartupWorkspace(value: string | undefined): value is StartupWorkspace {
    return value === "empty" || value === "last" || value === "path";
}

/**
 * The "General" settings tab: interface language, startup workspace,
 * notification duration, workspace history and the reset action.
 *
 * Every control is controlled by the configuration store, so a failed write
 * (reported by {@link saveConfig}) leaves the displayed value untouched instead
 * of showing a choice the backend rejected.
 *
 * Language keeps its own ordering rule: the choice is persisted before i18n is
 * switched, following the store's persist-then-commit contract. Switching first
 * would leave the session in a language the saved configuration does not match.
 */
function AveSettingsGeneral() {
    const { t } = useTranslation();
    const config = useConfigStore((state) => state.config);
    const storedLanguage = config?.language;
    const update = useConfigStore((state) => state.update);

    const [confirmingReset, setConfirmingReset] = useState(false);

    const [pathDraft, setPathDraft] = useState(config?.startup_workspace_path ?? "");
    const storedPath = config?.startup_workspace_path ?? "";

    // Everything ships only for Windows, so the option is hidden and never
    // probed elsewhere.
    const everythingAvailable = isWindowsPlatform();

    // Probed once when this page mounts; the backend caches the answer for two
    // seconds, so switching tabs does not start a probe storm.
    const { status: everythingStatus, refresh: refreshEverything } =
        useEverythingStatus(everythingAvailable);

    // Imported configurations (reset, manual edit) must replace an unfinished
    // draft, otherwise the field would keep advertising a discarded path.
    useEffect(() => {
        setPathDraft(storedPath);
    }, [storedPath]);

    // Show what i18n actually uses, not the raw stored value: a hand-edited
    // `config.json` may name a pack this build lacks, and the dropdown would
    // otherwise render an empty trigger with no option selected.
    const language =
        storedLanguage !== undefined && isLangCode(storedLanguage) ? storedLanguage : DEFAULT_LANG;

    const storedFontFamily = normalizeFontFamily(config?.font_family ?? "");
    // The field shows the effective stack, like the editor page's font field;
    // an empty configuration therefore starts on the stylesheet default.
    const [fontFamily, setFontFamily] = useState(storedFontFamily || DEFAULT_INTERFACE_FONT);

    useEffect(() => {
        setFontFamily(storedFontFamily || DEFAULT_INTERFACE_FONT);
    }, [storedFontFamily]);

    /**
     * Persists the interface font on blur / Enter. An empty field would wipe the
     * whole stack, so it reverts to the stored value instead.
     */
    async function commitFontFamily(): Promise<void> {
        const next = normalizeFontFamily(fontFamily);

        // An empty field would wipe the stack; fall back to the effective value.
        if (next === "") {
            setFontFamily(storedFontFamily || DEFAULT_INTERFACE_FONT);
            return;
        }

        // The field starts on the stylesheet default, so an untouched field must
        // not pin that default into the configuration.
        const untouchedDefault = storedFontFamily === "" && next === DEFAULT_INTERFACE_FONT;
        if (next === storedFontFamily || untouchedDefault) {
            setFontFamily(next);
            return;
        }

        if (!(await saveConfig({ font_family: next }))) {
            setFontFamily(storedFontFamily || DEFAULT_INTERFACE_FONT);
        }
    }

    const options: AveDropdownOption[] = SUPPORTED_LANGS.map((code) => ({
        value: code,
        label: t(`ave.language.${code}`),
    }));

    const startupWorkspace = isStartupWorkspace(config?.startup_workspace)
        ? config.startup_workspace
        : DEFAULT_STARTUP_WORKSPACE;

    async function changeLanguage(value: string): Promise<void> {
        if (!isLangCode(value) || value === language) return;

        try {
            await update({ language: value });
        } catch (error) {
            log.error("Failed to persist the interface language:", error);
            notification.error(t("ave.notification.settings.save-failed"));
            return;
        }

        try {
            await switchLang(value);
        } catch (error) {
            // Persisted but not applied: the next launch retries from the
            // stored value, so this costs only the current session.
            log.error("Failed to switch the interface language:", error);
        }
    }

    function changeStartupWorkspace(value: string): void {
        if (!isStartupWorkspace(value)) return;
        void saveConfig({ startup_workspace: value });
    }

    /**
     * Persists the path draft, reverting the field when the write fails so the
     * UI never claims a path the backend does not have.
     */
    async function commitStartupPath(): Promise<void> {
        const next = pathDraft.trim();
        if (next === storedPath) return;

        if (!(await saveConfig({ startup_workspace_path: next }))) {
            setPathDraft(storedPath);
        }
    }

    async function browseStartupPath(): Promise<void> {
        try {
            const selected = await open({ directory: true, multiple: false });
            if (typeof selected !== "string") return;

            setPathDraft(selected);
            await saveConfig({ startup_workspace_path: selected });
        } catch (error) {
            log.error("Failed to choose the startup workspace:", error);
            notification.error(t("ave.notification.settings.save-failed"));
        }
    }

    /**
     * Restores every backend default. Resetting replaces the whole
     * configuration, so the store commits the already-persisted value (a
     * `set()` would write it a second time) and the theme/language are applied
     * to the running session.
     */
    async function resetAll(): Promise<void> {
        let reset: Awaited<ReturnType<typeof configApi.reset>>;
        try {
            reset = await configApi.reset();
        } catch (error) {
            log.error("Failed to reset the configuration:", error);
            notification.error(t("ave.notification.settings.save-failed"));
            setConfirmingReset(false);
            return;
        }

        useConfigStore.getState().commit(reset);
        applyTheme(resolveTheme(reset));

        const resetLanguage = reset.language;
        const nextLanguage =
            resetLanguage !== undefined && isLangCode(resetLanguage) ? resetLanguage : DEFAULT_LANG;

        try {
            await switchLang(nextLanguage);
        } catch (error) {
            log.error("Failed to switch the interface language after reset:", error);
        }

        notification.success(t("ave.settings.general.reset.done"));
        setConfirmingReset(false);
    }

    return (
        <div className={"ave-settings__general"}>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.tab-bar.general.language"} />}>
                <AveSettingsOption
                    heading={
                        <AveText
                            tKey={"ave.settings.tab-bar.general.language.interface-language"}
                        />
                    }
                    control={
                        <AveDropdown
                            options={options}
                            value={language}
                            onChange={changeLanguage}
                            readOnly={true}
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.general.startup"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.general.startup.workspace"} />}
                    subheading={
                        <AveText tKey={"ave.settings.general.startup.workspace.description"} />
                    }
                    control={
                        <AveSegmented value={startupWorkspace} onChange={changeStartupWorkspace}>
                            <AveSegmented.item value={"empty"}>
                                <AveText tKey={"ave.settings.general.startup.workspace.empty"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"last"}>
                                <AveText tKey={"ave.settings.general.startup.workspace.last"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"path"}>
                                <AveText tKey={"ave.settings.general.startup.workspace.path"} />
                            </AveSegmented.item>
                        </AveSegmented>
                    }
                />
                {startupWorkspace === "path" ? (
                    <AveSettingsOption
                        heading={<AveText tKey={"ave.settings.general.startup.workspace.path"} />}
                        control={
                            <>
                                <AveInput
                                    value={pathDraft}
                                    placeholder={t(
                                        "ave.settings.general.startup.workspace.path-placeholder",
                                    )}
                                    onChange={(event) => setPathDraft(event.currentTarget.value)}
                                    onBlur={() => void commitStartupPath()}
                                    onEnter={() => void commitStartupPath()}
                                />
                                <AveButton
                                    icon={<AveIcon name={"folder-open"} size={"small"} />}
                                    text={
                                        <AveText
                                            tKey={"ave.settings.general.startup.workspace.browse"}
                                        />
                                    }
                                    onClick={() => void browseStartupPath()}
                                />
                            </>
                        }
                    />
                ) : null}
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.general.startup.restore-files"} />}
                    subheading={
                        <AveText tKey={"ave.settings.general.startup.restore-files.description"} />
                    }
                    control={
                        <AveSwitch
                            checked={config?.restore_open_files !== false}
                            onCheckedChange={(checked) => {
                                void saveConfig({ restore_open_files: checked });

                                // Turning the feature off must not leave the
                                // recorded tabs behind for a later re-enable.
                                if (!checked) pruneWorkspaceSessions(null);
                            }}
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.general.notifications"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.general.notifications.duration"} />}
                    subheading={
                        <AveText tKey={"ave.settings.general.notifications.duration.description"} />
                    }
                    control={
                        <AveNumberInput
                            value={
                                config?.notification_duration_seconds ??
                                DEFAULT_NOTIFICATION_SECONDS
                            }
                            min={1}
                            max={10}
                            onChange={(value) =>
                                void saveConfig({ notification_duration_seconds: value })
                            }
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.general.workspace"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.general.workspace.history-limit"} />}
                    subheading={
                        <AveText
                            tKey={"ave.settings.general.workspace.history-limit.description"}
                        />
                    }
                    control={
                        <AveNumberInput
                            value={config?.workspace_history_limit ?? DEFAULT_HISTORY_LIMIT}
                            min={0}
                            max={10}
                            onChange={(value) =>
                                void saveConfig({ workspace_history_limit: value })
                            }
                        />
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.general.workspace.show-hidden"} />}
                    subheading={
                        <AveText tKey={"ave.settings.general.workspace.show-hidden.description"} />
                    }
                    control={
                        <AveSwitch
                            checked={config?.show_hidden_files !== false}
                            onCheckedChange={(checked) => {
                                void saveConfig({ show_hidden_files: checked });
                            }}
                        />
                    }
                />
                {everythingAvailable && (
                    <AveSettingsOption
                        heading={<AveText tKey={"ave.settings.general.workspace.everything"} />}
                        subheading={
                            <AveText
                                tKey={"ave.settings.general.workspace.everything.description"}
                            />
                        }
                        control={
                            <AveSwitch
                                checked={config?.everything_enabled !== false}
                                onCheckedChange={(checked) => {
                                    void saveConfig({ everything_enabled: checked });
                                    // A fresh check is cheap only while the page needs it.
                                    if (checked) void refreshEverything(true);
                                }}
                            />
                        }
                        expanded={true}
                    >
                        <p
                            className={"everything-status"}
                            data-running={String(everythingStatus?.usable === true)}
                        >
                            <AveText
                                tKey={
                                    everythingStatus?.usable === true
                                        ? "ave.settings.general.workspace.everything.status-running"
                                        : "ave.settings.general.workspace.everything.status-stopped"
                                }
                            />
                            <span className={"everything-status__dot"} aria-hidden={"true"} />
                        </p>
                    </AveSettingsOption>
                )}
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.general.font"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.general.font.family"} />}
                    subheading={<AveText tKey={"ave.settings.general.font.family.description"} />}
                    control={
                        <AveInput
                            value={fontFamily}
                            placeholder={t("ave.settings.general.font.family-placeholder")}
                            onChange={(event) => setFontFamily(event.currentTarget.value)}
                            onBlur={() => void commitFontFamily()}
                            onEnter={() => void commitFontFamily()}
                        />
                    }
                    expanded={true}
                >
                    <AveFontPreview family={fontFamily} />
                </AveSettingsOption>
            </AveSettingsPanel>
            <AveSettingsResetPanel
                section={"general"}
                descriptionKey={"ave.settings.general.reset.current-description"}
            >
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.general.reset.all"} />}
                    subheading={<AveText tKey={"ave.settings.general.reset.all.description"} />}
                    control={
                        confirmingReset ? (
                            <></>
                        ) : (
                            <AveButton
                                className={"reset-button"}
                                icon={<AveIcon name={"reset"} size={"small"} />}
                                text={<AveText tKey={"ave.settings.general.reset.action"} />}
                                variant={"primary"}
                                onClick={() => setConfirmingReset(true)}
                            />
                        )
                    }
                    expanded={confirmingReset}
                >
                    <AveInlineConfirm
                        message={
                            <>
                                <strong>{t("ave.settings.general.reset.confirm-title")}</strong>{" "}
                                {t("ave.settings.general.reset.confirm-content")}
                            </>
                        }
                        confirmLabel={t("ave.settings.general.reset.action")}
                        cancelLabel={t("ave.dialog.cancel")}
                        danger
                        onConfirm={resetAll}
                        onCancel={() => setConfirmingReset(false)}
                    />
                </AveSettingsOption>
            </AveSettingsResetPanel>
        </div>
    );
}

export default AveSettingsGeneral;
