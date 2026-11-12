import "./ave-content.scss";
import AveTabBar from "@/components/common/tab-bar/AveTabBar.tsx";
import { notification } from "@/stores/notification.ts";

function AveContent() {
    return (
        <main className={"ave-content"}>
            <AveTabBar />
            {/* TODO: Notification Test */}
            <div className={"test"}>
                <button onClick={() => notification.info("这是一条默认通知")}>Info</button>
                <button onClick={() => notification.warning("这条通知 5 秒后关闭", 5)}>
                    Warning
                </button>
                <button onClick={() => notification.success("这条通知不会自动关闭", -1)}>
                    Success
                </button>
                <button
                    onClick={() => notification.error("没有倒计时, 关闭按钮被强制开启", -1, false)}
                >
                    Error
                </button>
            </div>
        </main>
    );
}

export default AveContent;
