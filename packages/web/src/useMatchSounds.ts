import { useEffect, useRef } from "react";
import type { MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds, type MatchSeats } from "./matchSounds";
import { playSounds } from "./soundPlayer";

// 对局音效 hook：挂在房间页、所有提前返回之前（结算时牌桌会卸载，挂在
// 牌桌里会漏掉与胜负同批的声音）。从房间页拿到事件列表与连接状态，调用
// 纯函数 matchSounds 算出待播列表，交给播放器排程；播什么全由纯函数决定，
// 本 hook 不做任何规则判断。
//
// 已处理列表的初值等于挂载时的事件列表（照 useMatchAnimations 的
// useRef(events) 写法）：刷新、重连、重挂载时之前发生的事不算刚到的，
// 都不重播。

export function useMatchSounds(
  events: ReadonlyArray<MatchEvent>,
  linkState: RoomLinkState,
  meId: string,
  matchSeats: MatchSeats | undefined,
): void {
  // 已处理完的事件列表（累积）：算「刚到的批次」用；初始就指向挂载时的
  // 事件列表，从空比起会重播之前发生的对局
  const processedEventsRef = useRef<ReadonlyArray<MatchEvent>>(events);

  useEffect(() => {
    const sounds = matchSounds({
      processedEvents: processedEventsRef.current,
      latestEvents: events,
      linkState,
      meId,
      matchSeats,
      random: Math.random,
    });
    processedEventsRef.current = events;
    if (sounds.length > 0) {
      playSounds(sounds);
    }
  }, [events, linkState, meId, matchSeats]);
}
