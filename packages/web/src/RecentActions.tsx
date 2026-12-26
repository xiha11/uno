import { useEffect, useRef, useState } from "react";
import type { MatchEvent } from "@uno/client-core";
import type { NicknameEntry } from "./describeEvent";
import { incomingEvents } from "./matchAnimations";
import { recentActionLines } from "./recentActionLines";
import styles from "./RecentActions.module.css";

// 最近动作提示（issue #11 修复）：牌桌顶部一块，显示「最近一批」对局事件的
// 全部文案，每条一行（最多 4 行，新的在最下面）——之前只显示最后一条，
// 一串动作看不全（例如 AI 质疑 +4 只能看到「你 摸了 4 张牌」）。
// 「最近一批」= 本次事件列表相对上一次新增的部分（快照附带的是自上次以来
// 的新事件，累积列表里的分界用 matchAnimations.incomingEvents 的公共前缀算）。
// 没有事件时显示占位文案。更新时读屏自动播报（aria-live="polite"），整批
// 连成一句读出（行与行之间有空白分隔，视觉上靠 display: block 分行）。

interface RecentActionsProps {
  /** 对局事件，按发生顺序（累积列表）；显示的是最近一批 */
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
  // 初始显示挂载时事件列表的文案（列表尾部就是最近一批或其尾部）；
  // 之后每次列表变化，把刚到的批次整批换成新文案
  const [lines, setLines] = useState<string[]>(() =>
    recentActionLines(events, nicknames, meId),
  );
  // 已显示过的事件列表：算「刚到的」部分用；挂载时与初始显示一致，
  // effect 里同值前缀算出空批次，不会重复显示
  const consumedEventsRef = useRef<ReadonlyArray<MatchEvent>>(events);

  useEffect(() => {
    const incoming = incomingEvents(consumedEventsRef.current, events);
    consumedEventsRef.current = events;
    if (incoming.length === 0) {
      return;
    }
    setLines(recentActionLines(incoming, nicknames, meId));
  }, [events, nicknames, meId]);

  return (
    <p className={styles.recentAction} aria-live="polite">
      {lines.length === 0
        ? "对局进行中"
        : lines.map((line, index) => (
            <span key={index} className={styles.recentActionLine}>
              {index > 0 ? " " : undefined}
              {line}
            </span>
          ))}
    </p>
  );
}
