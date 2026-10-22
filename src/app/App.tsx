import "./App.scss";
import {useTranslation} from "react-i18next";
// import {selectConfig, useConfigStore} from "@/stores/config.ts";

function App() {
    // const cfg = useConfigStore(selectConfig);
    // update config: `useConfigStore.getState().update({ key: value });`

    const {t} = useTranslation();

    return (
        <main className="container">
            <span>{t("app.name")}</span>
        </main>
    );
}

export default App;
