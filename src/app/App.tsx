import "./App.scss";
import AveTopbar from "@layout/topbar/AveTopbar.tsx";
import AveSidebar from "@layout/sidebar/AveSidebar.tsx";
import AveContent from "@layout/content/AveContent.tsx";
import AveFooter from "@layout/footer/AveFooter.tsx";
import AveDialog from "@ui/dialog/AveDialog.tsx";

function App() {
    return (
        <div className="app">
            <AveTopbar />
            <AveSidebar />
            <AveContent />
            <AveFooter />
            <AveDialog />
        </div>
    );
}

export default App;
