import { useRoomStore } from "./roomStore";
import styles from "./App.module.css";

// 最近一次被拒错误的提示行（App.module.css 的 .error，role="alert" 读屏播报）。
// 首页、加入页与房间页的三个形态共用这一份 JSX；清除时机由各页面掌握
// （路由变化或重新提交时清，见 App.tsx 与各页面）。
export default function ErrorText() {
  const error = useRoomStore((state) => state.error);
  if (error === undefined) {
    return null;
  }
  return (
    <p className={styles.error} role="alert">
      {error.message}
    </p>
  );
}
