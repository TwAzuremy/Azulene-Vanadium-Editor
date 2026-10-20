import i18n from 'i18next';
import {code} from "../types/i18n/code.type.ts";
import Backend from "@/i18n/backend.ts";
import {initReactI18next} from "react-i18next";

export const SUPPORTED_LANGS = ["zh_cn", "en_us"] as const;

function getInitialLang(): code {
    return "en_us";
}

export async function setupI18n() {
    await i18n
        .use(Backend)
        .use(initReactI18next)
        .init({
            lng: getInitialLang(),
            fallbackLng: "en_us",
            supportedLngs: [...SUPPORTED_LANGS],
            load: 'currentOnly',
            interpolation: {escapeValue: false},
            react: {useSuspense: false}
        })

    return i18n;
}

export async function switchLang(code: code) {
    await i18n.changeLanguage(code);

    console.log(code);
}