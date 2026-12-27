import { useEffect, useState } from "react";
import type { ErrorMessage } from "@uno/client-core";
import {
  MATCH_ERROR_VISIBLE_MS,
  matchErrorHintUpdate,
  type MatchErrorHintState,
} from "./matchErrorHint";
import styles from "./MatchTable.module.css";

// 服务器拒绝的提示（前端修复五）：挂载即显示文案、几秒后自动消失（到点
// 返回 null，操作区高度由 .actionArea 的最小高度兜住、不把手牌顶得跳动）；
// 显示与到期的状态推进在 matchErrorHint（纯函数，有单测）。
// 父级用文案做 key：新的拒绝（换了文案）重挂载、重新计时。
export default function MatchErrorHint({ error }: { error: ErrorMessage }) {
  const [state, setState] = useState<MatchErrorHintState>(() =>
    matchErrorHintUpdate({ kind: "server_error", error }),
  );
  useEffect(() => {
    if (state.text === undefined) {
      return;
    }
    const timer = window.setTimeout(
      () => setState(matchErrorHintUpdate({ kind: "dismiss" })),
      MATCH_ERROR_VISIBLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [state]);
  if (state.text === undefined) {
    return null;
  }
  return (
    <p className={styles.actionHint} aria-live="polite">
      {state.text}
    </p>
  );
}
