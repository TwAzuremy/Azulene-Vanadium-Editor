import {useState, useEffect} from "react";
import reactLogo from "@assets/react.svg";
import "./App.scss";
import { userApi } from "@api/user";
import AveIcon from "@ui/icon/AveIcon";
import {configApi} from "@api/config.ts";
import {useTranslation} from "react-i18next";
import {switchLang} from "@/i18n/index.ts";

function App() {
    const [greetMsg, setGreetMsg] = useState("");
    const [name, setName] = useState("");

    const [cfg, setCfg] = useState("");
    const {t} = useTranslation();

    async function greet() {
        // Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
        const result = await userApi.greet(name);
        setGreetMsg(result);
    }

    async function getConfig() {
        const result = await configApi.get();
        setCfg(result.test);
    }

    function random() {
        return (Math.floor(Math.random() * Math.floor(100))).toString();
    }

    async function setConfig() {
        const str = random();

        const result = await configApi.update({
            test: str
        });

        getConfig();
    }

    useEffect(() => {
        getConfig();
    }, [])

    return (
        <main className="container">
            <h1>Welcome to Tauri + React</h1>
            <AveIcon name="close" />
            <p>{cfg}</p>

            <button onClick={setConfig}>
                Config Test
            </button>

            <p>{t("test")}</p>
            <button onClick={() => switchLang('zh_cn')}>中文</button>
            <button onClick={() => switchLang('en_us')}>EN</button>

            <div className="row">
                <a href="https://vite.dev" target="_blank">
                    <img src="/vite.svg" className="logo vite" alt="Vite logo" />
                </a>
                <a href="https://tauri.app" target="_blank">
                    <img src="/tauri.svg" className="logo tauri" alt="Tauri logo" />
                </a>
                <a href="https://react.dev" target="_blank">
                    <img src={reactLogo} className="logo react" alt="React logo" />
                </a>
            </div>
            <p>Click on the Tauri, Vite, and React logos to learn more.</p>

            <form
                className="row"
                onSubmit={(e) => {
                    e.preventDefault();
                    greet();
                }}
            >
                <input
                    id="greet-input"
                    onChange={(e) => setName(e.currentTarget.value)}
                    placeholder="Enter a name..."
                />
                <button type="submit">Greet</button>
            </form>
            <p>{greetMsg}</p>
        </main>
    );
}

export default App;
