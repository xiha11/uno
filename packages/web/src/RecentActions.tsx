import type { MatchEvent } from "@uno/client-core";
import { describeEvent, type NicknameEntry } from "./describeEvent";
import styles from "./RecentActions.module.css";

// 最近动作提示（issue #19）：牌桌顶部一行，显示最后一条对局事件的中文文案，
// 由快照附带的事件列表驱动；没有事件时显示占位文案。
// 更新时读屏自动播报（aria-live="polite"），不需要抢焦点。

interface RecentActionsProps {
  /** 对局事件，按发生顺序；显示的是最后一条 */
  events: ReadonlyArray<MatchEvent>;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 我自己的 playerId，决定「你 / 昵称」的人称 */
  meId: string;
}

export default function RecentActions({
  events,
  nicknames,
  meId,
}: RecentActionsProps) {
  const last = events.at(-1);
  const text =
    last === undefined ? "对局进行中" : describeEvent(last, nicknames, meId);
  return (
    <p className={styles.recentAction} aria-live="polite">
      {text}
    </p>
  );
}
