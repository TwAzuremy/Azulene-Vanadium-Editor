import "./App.scss";
import AveTopbar from "@layout/topbar/AveTopbar.tsx";
import AveSidebar from "@layout/sidebar/AveSidebar.tsx";
import AveContent from "@layout/content/AveContent.tsx";
import AveFooter from "@layout/footer/AveFooter.tsx";

function App() {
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
