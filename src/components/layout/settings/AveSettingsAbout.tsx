import "./ave-settings-about.scss";
import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import AveText from "@ui/text/AveText.tsx";
import AveButton from "@ui/button/AveButton.tsx";
import AveIcon from "@ui/icon/AveIcon.tsx";
import AveTooltip from "@ui/tooltip/AveTooltip.tsx";
import { log } from "@/log/log.ts";

import FEATHER from "@assets/logos/feather.svg?react";
import ICONPARK from "@assets/logos/iconpark.svg?react";
import STORYSET from "@assets/logos/storyset.svg?react";

/**
 * The "About" settings panel: author, application version, privacy notice and
 * the third-party credits.
 *
 * The author name and the whole "resources & assets" panel are intentionally
 * untranslated: they are proper nouns (the author, product, icon-set and font
 * names) plus licence text, whose original spelling must not follow the
 * interface language. The remaining labels are keyed so the chrome around them
 * matches the rest of the settings dialog.
 */
function AveSettingsAbout() {
    const { t } = useTranslation();
    const LOGO = `${import.meta.env.BASE_URL}azulene.svg`;
    const [version, setVersion] = useState("");

    // Read the version from the bundle rather than hard-coding it here, so the
    // panel follows `tauri.conf.json` and matches the sidebar footer.
    useEffect(() => {
        getVersion()
            .then((value) => setVersion(value))
            .catch((error) => log.error("Failed to read the application version:", error));
    }, []);

    // The external links carry their target in `data-url` instead of a plain
    // anchor because the panel never navigates the webview itself: the URL is
    // handed to the OS browser through the opener plugin. Entries without a URL
    // (the project page, until it is published) stay inert.
    const openSourceUrl = (event: MouseEvent<HTMLButtonElement>) => {
        const url = event.currentTarget.dataset.url;
        if (url === undefined || url === "" || !/^https?:\/\//u.test(url)) {
            return;
        }
        openUrl(url).catch((error) => log.error("Failed to open the source URL:", error));
    };

    return (
        <div className={"ave-settings__about"}>
            <div className={"ave-settings__about__panel"}>
                <h4 className={"ave-settings__about__panel__heading"}>
                    <AveText tKey={"ave.settings.about.title"} />
                </h4>
                <div className={"ave-settings__about__panel__content"}>
                    <img
                        className={"ave-settings__about--logo"}
                        src={"/author.png"}
                        alt={"AUTHOR"}
                        draggable={false}
                    />
                    <h4 className={"ave-settings__about--heading"}>
                        <AveText tKey={"天蔚 / Azuremy"} noTranslate={true} />
                    </h4>
                    <h5 className={"ave-settings__about--description"}>
                        <AveText tKey={"ave.settings.about.author.description"} />
                    </h5>
                    <div className={"ave-settings__about--jump"}>
                        <AveTooltip
                            tip={<AveText tKey={"ave.settings.about.project-url"} />}
                            placement={"left"}
                        >
                            <AveButton
                                icon={<AveIcon name={"github"} />}
                                data-url={"https://github.com/TwAzuremy/Azulene-Vanadium-Editor"}
                                onClick={openSourceUrl}
                            />
                        </AveTooltip>
                    </div>
                </div>
                <div className={"ave-settings__about__panel__content"}>
                    <img
                        className={"ave-settings__about--logo"}
                        src={LOGO}
                        alt={"LOGO"}
                        draggable={false}
                    />
                    <h4 className={"ave-settings__about--heading"}>
                        <AveText tKey={"ave.app.brand.full-name"} />
                    </h4>
                    <h5 className={"ave-settings__about--description"}>
                        {version === "" ? "" : t("ave.settings.about.version", { version })}
                    </h5>
                    <div className={"ave-settings__about--jump"}>
                        <AveButton
                            icon={<AveIcon name={"update"} size={"small"} />}
                            text={<AveText tKey={"ave.settings.about.check-update"} />}
                        />
                    </div>
                </div>
            </div>
            <div className={"ave-settings__about__panel"}>
                <h4 className={"ave-settings__about__panel__heading"}>
                    <AveText tKey={"ave.settings.about.privacy"} />
                </h4>
                <div className={"ave-settings__about__panel__content"} data-layout={"flex"}>
                    <p className={"ave-settings__about--notice"}>
                        {t("ave.settings.about.privacy.body")}
                    </p>
                    <AveButton
                        icon={<AveIcon name={"issues"} />}
                        text={<AveText tKey={"ave.settings.about.issue-feedback"} />}
                        variant={"primary"}
                    />
                </div>
            </div>
            <div className={"ave-settings__about__panel"}>
                <h4 className={"ave-settings__about__panel__heading"}>
                    <AveText tKey={"ave.settings.about.license"} />
                </h4>
                <div className={"ave-settings__about__panel__content"} data-layout={"notice"}>
                    <p className={"ave-settings__about--notice"}>
                        {t("ave.settings.about.license.body")}
                    </p>
                    <AveButton
                        icon={<AveIcon name={"external-link"} />}
                        text={<AveText tKey={"ave.settings.about.license.link"} />}
                        variant={"primary"}
                        data-url={"https://www.gnu.org/licenses/gpl-3.0.html"}
                        onClick={openSourceUrl}
                    />
                </div>
            </div>
            <div className={"ave-settings__about__panel"}>
                <h4 className={"ave-settings__about__panel__heading"}>
                    <AveText tKey={"ave.settings.about.resources"} />
                </h4>
                <div className={"ave-settings__about__panel__content"}>
                    <FEATHER className={"ave-icon ave-settings__about--logo"} />
                    <h4 className={"ave-settings__about--heading"}>
                        <AveText tKey={"Feather"} noTranslate={true} />
                    </h4>
                    <h5 className={"ave-settings__about--description"}>
                        <AveText tKey={"Simply beautiful open source icons"} noTranslate={true} />
                    </h5>
                    <div className={"ave-settings__about--jump"}>
                        <AveTooltip
                            tip={<AveText tKey={"ave.settings.about.source"} />}
                            placement={"left"}
                        >
                            <AveButton
                                icon={<AveIcon name={"external-link"} />}
                                onClick={openSourceUrl}
                                data-url={"https://feathericons.com/"}
                            />
                        </AveTooltip>
                    </div>
                </div>
                <div className={"ave-settings__about__panel__content"}>
                    <ICONPARK className={"ave-icon ave-settings__about--logo"} />
                    <h4 className={"ave-settings__about--heading"}>
                        <AveText tKey={"IconPark"} noTranslate={true} />
                    </h4>
                    <h5 className={"ave-settings__about--description"}>
                        <AveText
                            tKey={"致力于构建高质量、统一化、可定义的图标资源"}
                            noTranslate={true}
                        />
                    </h5>
                    <div className={"ave-settings__about--jump"}>
                        <AveTooltip
                            tip={<AveText tKey={"ave.settings.about.source"} />}
                            placement={"left"}
                        >
                            <AveButton
                                icon={<AveIcon name={"external-link"} />}
                                onClick={openSourceUrl}
                                data-url={"https://iconpark.oceanengine.com/official"}
                            />
                        </AveTooltip>
                    </div>
                </div>
                <div className={"ave-settings__about__panel__content"}>
                    <STORYSET
                        className={"ave-icon ave-settings__about--logo"}
                        data-special={true}
                    />
                    <h4 className={"ave-settings__about--heading"}>
                        <AveText tKey={"Storyset"} noTranslate={true} />
                    </h4>
                    <h5 className={"ave-settings__about--description"}>
                        <AveText
                            tKey={"Awesome free customizable illustrations for your next project"}
                            noTranslate={true}
                        />
                    </h5>
                    <div className={"ave-settings__about--jump"}>
                        <AveTooltip
                            tip={<AveText tKey={"ave.settings.about.source"} />}
                            placement={"left"}
                        >
                            <AveButton
                                icon={<AveIcon name={"external-link"} />}
                                onClick={openSourceUrl}
                                data-url={"https://storyset.com/"}
                            />
                        </AveTooltip>
                    </div>
                </div>
                <div className={"ave-settings__about__panel__content"}>
                    <h4 className={"ave-settings__about--heading"}>
                        <AveText tKey={"Poppins"} noTranslate={true} />
                    </h4>
                    <h5 className={"ave-settings__about--description"}>
                        <AveText
                            tKey={"SIL Open Font License 1.1 — © Indian Type Foundry"}
                            noTranslate={true}
                        />
                    </h5>
                    <div className={"ave-settings__about--jump"}>
                        <AveTooltip
                            tip={<AveText tKey={"ave.settings.about.source"} />}
                            placement={"left"}
                        >
                            <AveButton
                                icon={<AveIcon name={"external-link"} />}
                                onClick={openSourceUrl}
                                data-url={"https://fonts.google.com/specimen/Poppins?query=poppins"}
                            />
                        </AveTooltip>
                    </div>
                </div>
                <div className={"ave-settings__about__panel__content"}>
                    <h4 className={"ave-settings__about--heading"}>
                        <AveText tKey={"JetBrains Mono"} noTranslate={true} />
                    </h4>
                    <h5 className={"ave-settings__about--description"}>
                        <AveText
                            tKey={
                                "SIL Open Font License 1.1 — © JetBrains / The JetBrains Mono Project Authors"
                            }
                            noTranslate={true}
                        />
                    </h5>
                    <div className={"ave-settings__about--jump"}>
                        <AveTooltip
                            tip={<AveText tKey={"ave.settings.about.source"} />}
                            placement={"left"}
                        >
                            <AveButton
                                icon={<AveIcon name={"external-link"} />}
                                onClick={openSourceUrl}
                                data-url={"https://www.jetbrains.com/lp/mono/"}
                            />
                        </AveTooltip>
                    </div>
                </div>
            </div>
            <p className={"copyright"}>Copyright © 2026 Azuremy</p>
        </div>
    );
}

export default AveSettingsAbout;
