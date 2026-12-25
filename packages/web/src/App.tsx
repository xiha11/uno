import styles from "./App.module.css";
import { gameName } from "./config";

export default function App() {
  return (
    <main className={styles.app}>
      <h1 className={styles.title}>{gameName}</h1>
      <p className={styles.note}>
        这是占位页。房间与对局功能将在后续任务加入。
      </p>
    </main>
  );
}
