import "./App.scss";
import AveTopbar from "@layout/topbar/AveTopbar.tsx";
import AveSidebar from "@layout/sidebar/AveSidebar.tsx";
import AveContent from "@layout/content/AveContent.tsx";
import AveFooter from "@layout/footer/AveFooter.tsx";

// import {selectConfig, useConfigStore} from "@/stores/config.ts";

function App() {
    // const cfg = useConfigStore(selectConfig);
    // update config: `useConfigStore.getState().update({ key: value });`

    return (
        <div className="app">
            <AveTopbar/>
            <AveSidebar/>
            <AveContent/>
            <AveFooter/>
        </div>
    );
}

export default App;
