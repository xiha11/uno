import { useEffect } from "react";
import type { ConnectionStatus } from "@uno/client-core";
import { useConnectionStore } from "./connectionStore";
import { unoClient } from "./unoClient";
import styles from "./App.module.css";
import { gameName } from "./config";

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  disconnected: "未连接",
  connecting: "连接中",
  connected: "已连接",
  reconnecting: "重连中",
};

export default function App() {
  const status = useConnectionStore((state) => state.status);

  useEffect(() => {
    unoClient.start();
  }, []);

  return (
    <main className={styles.app}>
      <h1 className={styles.title}>{gameName}</h1>
      <p className={styles.status}>{STATUS_LABELS[status]}</p>
      <p className={styles.note}>
        这是占位页。房间与对局功能将在后续任务加入。
      </p>
    </main>
  );
}
