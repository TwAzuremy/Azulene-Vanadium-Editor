import "./App.scss";
import AveTopbar from "@layout/topbar/AveTopbar.tsx";
import AveSidebar from "@layout/sidebar/AveSidebar.tsx";
import AveContent from "@layout/content/AveContent.tsx";
import AveFooter from "@layout/footer/AveFooter.tsx";
import AveDialog from "@ui/dialog/AveDialog.tsx";
import AveContextMenu from "@ui/context-menu/AveContextMenu.tsx";
import AveNotification from "@ui/notification/AveNotification.tsx";

function App() {
    return (
        <div className="app">
            <AveTopbar />
            <AveSidebar />
            <AveContent />
            <AveFooter />
            <AveDialog />
            <AveContextMenu />
            <AveNotification />
        </div>
    );
}

export default App;
