import { useConnectionStore } from "./connectionStore";
import { STATUS_LABELS } from "./statusText";
import styles from "./App.module.css";

// 连接状态的一行显示；首页和加入页都放一条（按钮可用性跟着它走）。
export default function ConnectionStatusText() {
  const status = useConnectionStore((state) => state.status);
  return <p className={styles.status}>{STATUS_LABELS[status]}</p>;
}
