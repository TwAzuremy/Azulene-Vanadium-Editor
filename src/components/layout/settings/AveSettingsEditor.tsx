import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import AveText from "@ui/text/AveText.tsx";
import AveSettingsOption from "@layout/settings/AveSettingsOption.tsx";
import AveSettingsPanel from "@layout/settings/AveSettingsPanel.tsx";
import AveSettingsResetPanel from "@layout/settings/AveSettingsResetPanel.tsx";
import AveFontPreview from "@layout/settings/AveFontPreview.tsx";
import AveLigaturePreview from "@layout/settings/AveLigaturePreview.tsx";
import AveSwitch from "@ui/switch/AveSwitch.tsx";
import AveNumberInput from "@ui/input/AveNumberInput.tsx";
import AveInput from "@ui/input/AveInput.tsx";
import AveSegmented from "@ui/segmented/AveSegmented.tsx";
import { useConfigStore } from "@/stores/config.ts";
import { saveEditor } from "@/features/settings/configSettings.ts";

/** Defaults mirrored from `EditorConfig::default()` in the backend. */
const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 1000;
const DEFAULT_OPEN_CONCURRENCY = 2;
const DEFAULT_CACHE_COUNT = 5;
const DEFAULT_CACHE_BYTES = 128 * 1024 * 1024;
const DEFAULT_INDENT_SIZE = 4;
const DEFAULT_TAB_SIZE = 4;
const DEFAULT_FONT_FAMILY = "JetBrains Mono, Source Han Sans CN";
const DEFAULT_FONT_SIZE = 14;

const BYTES_PER_MEGABYTE = 1024 * 1024;

/** Picks one of `values`, falling back to `fallback` for unknown stored text. */
function pickOption<T extends string>(
    value: string | undefined,
    values: readonly T[],
    fallback: T,
): T {
    return value !== undefined && (values as readonly string[]).includes(value)
        ? (value as T)
        : fallback;
}

/**
 * The "Editor" settings tab: autosave, tab loading, state cache, editor display
 * and fonts.
 *
 * Every control writes through {@link saveEditor}, which merges the patch onto
 * the stored `EditorConfig` — a nested patch replaces the whole object on the
 * backend, so sending only the changed field would reset the rest.
 *
 * Wrap and indentation reach the open document through compartments in
 * `codeMirrorEditor.ts`; line numbers and fonts are applied as attributes and
 * CSS custom properties, so those update live.
 */
function AveSettingsEditor() {
    const { t } = useTranslation();
    const editor = useConfigStore((state) => state.config?.editor);

    const storedFontFamily = editor?.fontFamily ?? DEFAULT_FONT_FAMILY;
    const [fontFamily, setFontFamily] = useState(storedFontFamily);

    // A reset or an external write must replace an unfinished draft.
    useEffect(() => {
        setFontFamily(storedFontFamily);
    }, [storedFontFamily]);

    const wrapMode = pickOption(editor?.wrapMode, ["auto", "on", "off"] as const, "auto");
    const indentStyle = pickOption(editor?.indentStyle, ["auto", "space", "tab"] as const, "auto");
    const cacheMegabytes = Math.round(
        (editor?.stateCacheBytes ?? DEFAULT_CACHE_BYTES) / BYTES_PER_MEGABYTE,
    );

    /**
     * Persists the font-family draft on blur / Enter; an empty field would make
     * the CSS variable invalid, so it reverts to the stored value instead.
     */
    async function commitFontFamily(): Promise<void> {
        const next = fontFamily.trim();
        if (next === storedFontFamily) return;

        if (next === "") {
            setFontFamily(storedFontFamily);
            return;
        }

        if (!(await saveEditor({ fontFamily: next }))) {
            setFontFamily(storedFontFamily);
        }
    }

    return (
        <div className={"ave-settings__editor"}>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.editor.autosave"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.autosave.enabled"} />}
                    subheading={
                        <AveText tKey={"ave.settings.editor.autosave.enabled.description"} />
                    }
                    control={
                        <AveSwitch
                            checked={editor?.autosaveEnabled !== false}
                            onCheckedChange={(checked) =>
                                void saveEditor({ autosaveEnabled: checked })
                            }
                        />
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.autosave.debounce"} />}
                    subheading={
                        <AveText tKey={"ave.settings.editor.autosave.debounce.description"} />
                    }
                    control={
                        <AveNumberInput
                            value={editor?.autosaveDebounceMs ?? DEFAULT_AUTOSAVE_DEBOUNCE_MS}
                            min={50}
                            max={5000}
                            step={50}
                            onChange={(value) => void saveEditor({ autosaveDebounceMs: value })}
                        />
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.autosave.on-blur"} />}
                    subheading={
                        <AveText tKey={"ave.settings.editor.autosave.on-blur.description"} />
                    }
                    control={
                        <AveSwitch
                            checked={editor?.autosaveOnBlur !== false}
                            onCheckedChange={(checked) =>
                                void saveEditor({ autosaveOnBlur: checked })
                            }
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.editor.files"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.files.concurrency"} />}
                    subheading={
                        <AveText tKey={"ave.settings.editor.files.concurrency.description"} />
                    }
                    control={
                        <AveNumberInput
                            value={editor?.openConcurrency ?? DEFAULT_OPEN_CONCURRENCY}
                            min={1}
                            max={8}
                            onChange={(value) => void saveEditor({ openConcurrency: value })}
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.editor.cache"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.cache.count"} />}
                    subheading={<AveText tKey={"ave.settings.editor.cache.count.description"} />}
                    control={
                        <AveNumberInput
                            value={editor?.stateCacheCount ?? DEFAULT_CACHE_COUNT}
                            min={1}
                            max={20}
                            onChange={(value) => void saveEditor({ stateCacheCount: value })}
                        />
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.cache.bytes"} />}
                    subheading={<AveText tKey={"ave.settings.editor.cache.bytes.description"} />}
                    control={
                        <AveNumberInput
                            value={cacheMegabytes}
                            min={0}
                            max={1024}
                            allowManual={true}
                            onChange={(value) =>
                                void saveEditor({ stateCacheBytes: value * BYTES_PER_MEGABYTE })
                            }
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.editor.display"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.display.wrap"} />}
                    control={
                        <AveSegmented
                            value={wrapMode}
                            onChange={(value) => void saveEditor({ wrapMode: value })}
                        >
                            <AveSegmented.item value={"auto"}>
                                <AveText tKey={"ave.settings.editor.display.wrap.auto"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"on"}>
                                <AveText tKey={"ave.settings.editor.display.wrap.on"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"off"}>
                                <AveText tKey={"ave.settings.editor.display.wrap.off"} />
                            </AveSegmented.item>
                        </AveSegmented>
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.display.line-numbers"} />}
                    control={
                        <AveSwitch
                            checked={editor?.lineNumbers !== false}
                            onCheckedChange={(checked) => void saveEditor({ lineNumbers: checked })}
                        />
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.display.indent-style"} />}
                    control={
                        <AveSegmented
                            value={indentStyle}
                            onChange={(value) => void saveEditor({ indentStyle: value })}
                        >
                            <AveSegmented.item value={"auto"}>
                                <AveText tKey={"ave.settings.editor.display.indent-style.auto"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"space"}>
                                <AveText tKey={"ave.settings.editor.display.indent-style.space"} />
                            </AveSegmented.item>
                            <AveSegmented.item value={"tab"}>
                                <AveText tKey={"ave.settings.editor.display.indent-style.tab"} />
                            </AveSegmented.item>
                        </AveSegmented>
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.display.indent-size"} />}
                    control={
                        <AveNumberInput
                            value={editor?.indentSize ?? DEFAULT_INDENT_SIZE}
                            min={1}
                            max={16}
                            onChange={(value) => void saveEditor({ indentSize: value })}
                        />
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.display.tab-size"} />}
                    control={
                        <AveNumberInput
                            value={editor?.tabSize ?? DEFAULT_TAB_SIZE}
                            min={1}
                            max={16}
                            onChange={(value) => void saveEditor({ tabSize: value })}
                        />
                    }
                />
            </AveSettingsPanel>
            <AveSettingsPanel heading={<AveText tKey={"ave.settings.editor.font"} />}>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.font.family"} />}
                    control={
                        <AveInput
                            value={fontFamily}
                            placeholder={t("ave.settings.editor.font.family-placeholder")}
                            onChange={(event) => setFontFamily(event.currentTarget.value)}
                            onBlur={() => void commitFontFamily()}
                            onEnter={() => void commitFontFamily()}
                        />
                    }
                />
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.font.size"} />}
                    control={
                        <AveNumberInput
                            value={editor?.fontSize ?? DEFAULT_FONT_SIZE}
                            min={12}
                            max={64}
                            allowManual={true}
                            onChange={(value) => void saveEditor({ fontSize: value })}
                        />
                    }
                    expanded={true}
                >
                    {/* The preview sits under the size row because it depends on
                        both settings: the family draft above and the saved size. */}
                    <AveFontPreview
                        family={fontFamily}
                        fontSize={editor?.fontSize ?? DEFAULT_FONT_SIZE}
                    />
                </AveSettingsOption>
                <AveSettingsOption
                    heading={<AveText tKey={"ave.settings.editor.font.ligatures"} />}
                    subheading={<AveText tKey={"ave.settings.editor.font.ligatures.description"} />}
                    control={
                        <AveSwitch
                            checked={editor?.ligatures !== false}
                            onCheckedChange={(checked) => void saveEditor({ ligatures: checked })}
                        />
                    }
                    expanded={true}
                >
                    <AveLigaturePreview
                        family={fontFamily}
                        fontSize={editor?.fontSize ?? DEFAULT_FONT_SIZE}
                        ligatures={editor?.ligatures !== false}
                    />
                </AveSettingsOption>
            </AveSettingsPanel>
            <AveSettingsResetPanel
                section={"editor"}
                descriptionKey={"ave.settings.editor.reset.current-description"}
            />
        </div>
    );
}

export default AveSettingsEditor;
