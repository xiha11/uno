import { useEffect, useRef, useState } from "react";
import type { MatchEvent } from "@uno/client-core";
import type { NicknameEntry } from "./describeEvent";
import { consumeEvents } from "./matchAnimations";
import {
  appendRecentActionLines,
  recentActionLines,
} from "./recentActionLines";
import styles from "./RecentActions.module.css";

// 最近动作提示（issue #11 修复，第二轮浏览器测试改为跨批次累积）：
// 牌桌顶部一块，显示最近的对局事件文案，每条一行（最多 4 行，新的在最下面）。
// 之前每个新批次整批替换显示，接受摸牌这类单独动作会把上一批冲掉
// （例如别人打 +4、我点「摸 4 张」后只剩「你 摸了 4 张牌」）——
// 现在跨批次追加，只在对局开始（批次里有 match_started）时清空；
// 累积与裁剪的算法在 recentActionLines.appendRecentActionLines（纯函数，有单测）。
// 「这一批」= 本次事件列表相对上一次新增的部分（快照附带的是自上次以来的
// 新事件，累积列表里的分界用 matchAnimations.consumeEvents 的公共前缀算）。
// 没有事件时显示占位文案。更新时读屏只朗读新增的行：可见块不再挂 aria-live
// （避免整块重读），另设一块视觉隐藏的 live 区，内容是每批新增的行。

interface RecentActionsProps {
  /** 对局事件，按发生顺序（累积列表）；显示的是最近的对局事件 */
  events: ReadonlyArray<MatchEvent>;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 我自己的 playerId，决定「你 / 昵称」的人称 */
  meId: string;
  /**
   * 此刻视图里的累计待摸张数（叠加链上，pendingDraw.count，issue #14）；
   * 新批次里叠加的 +2 文案要用它点出累计数，不在等待摸牌回应时没有
   */
  pendingDrawCount?: number;
}

export default function RecentActions({
  events,
  nicknames,
  meId,
  pendingDrawCount,
}: RecentActionsProps) {
  // 初始显示挂载时事件列表的文案（列表尾部最多 4 行）；
  // 之后每次列表变化，把刚到的批次追加到已有行的后面
  const [{ lines, announced }, setUpdate] = useState(() => ({
    lines: recentActionLines(events, nicknames, meId, pendingDrawCount),
    announced: [] as string[],
  }));
  // 已显示过的事件列表：算「刚到的」部分用；挂载时与初始显示一致，
  // effect 里同值前缀算出空批次，不会重复显示
  const consumedEventsRef = useRef<ReadonlyArray<MatchEvent>>(events);

  useEffect(() => {
    const { incoming, consumed } = consumeEvents(
      consumedEventsRef.current,
      events,
    );
    consumedEventsRef.current = consumed;
    if (incoming.length === 0) {
      return;
    }
    setUpdate((current) =>
      appendRecentActionLines(
        current.lines,
        incoming,
        nicknames,
        meId,
        pendingDrawCount,
      ),
    );
  }, [events, nicknames, meId, pendingDrawCount]);

  return (
    <div className={styles.recentActionWrap}>
      <p className={styles.recentAction}>
        {lines.length === 0
          ? "对局进行中"
          : lines.map((line, index) => (
              <span key={index} className={styles.recentActionLine}>
                {index > 0 ? " " : undefined}
                {line}
              </span>
            ))}
      </p>
      {/* 读屏朗读区：视觉隐藏，内容只是每批新增的行（行间空白分隔，连成一句） */}
      <p className={styles.recentActionLive} aria-live="polite">
        {announced.join(" ")}
      </p>
    </div>
  );
}
