import { useEffect, useRef } from "react";
import type { MatchEvent, MatchView, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";
import type { MatchSeats } from "./matchSounds.eventSounds";
import { useSoundSettingsStore } from "./soundSettingsStore";
import { playSounds } from "./soundPlayer";

// 对局音效 hook：挂在房间页、所有提前返回之前（结算时牌桌会卸载，挂在
// 牌桌里会漏掉与胜负同批的声音）。从房间页拿到事件列表、连接状态、对局
// 视图与回合计时剩余毫秒，调用纯函数 matchSounds 算出待播列表，交给播放
// 器排程；播什么全由纯函数决定，本 hook 不做任何规则判断。
//
// 已处理列表的初值等于挂载时的事件列表（照 useMatchAnimations 的
// useRef(events) 写法）：刷新、重连、重挂载时之前发生的事不算刚到的，
// 都不重播。提醒音（#43）没有事件，靠比较前后两份视图与前后两次回合计时
// 判定——上一次的值同样用 ref 保存：上一份视图初值是 undefined（挂载后
// 第一次，判定按「以前不是我 / 没有这个机会」处理），上一秒的剩余毫秒
// 初值取挂载时的 store 值（不从 undefined 比起，避免挂载瞬间多响一声）。
// 上一次的值在本 effect 里同步更新：StrictMode 开发模式 effect 双跑时，
// 第二次运行的「上一次」已经是第一次的「这一次」，不会把同一条提醒响两遍。
// 音效开关（#45）从开关 store 订阅（全局设置，与开关组件同一份状态）传给
// 纯函数：关时输出为空；从关到开时本 effect 重跑，但已处理列表已对齐到
// 最新、输出为空，不会重播积压的对局——打开的确认音由播放器在
// setSoundEffectEnabled 里播，不经过这里。我的 id 与座位/方向（#39，房间页传入）
// 让纯函数产生视角与声像；随机源传 Math.random。

export function useMatchSounds(
  events: ReadonlyArray<MatchEvent>,
  linkState: RoomLinkState,
  meId: string,
  matchSeats: MatchSeats | undefined,
  match: MatchView | undefined,
  turnRemainingMs: number | null,
): void {
  // 已处理完的事件列表（累积）：算「刚到的批次」用；初始就指向挂载时的
  // 事件列表，从空比起会重播之前发生的对局
  const processedEventsRef = useRef<ReadonlyArray<MatchEvent>>(events);
  // 上一份对局视图（#43 提醒音用）：挂载后第一次是 undefined
  const previousMatchRef = useRef<MatchView | undefined>(undefined);
  // 上一秒的回合计时剩余毫秒（#43 滴答用）：初值取挂载时的值，
  // 第一次运行上一秒与这一秒相同、不会滴
  const previousRemainingMsRef = useRef<number | null>(turnRemainingMs);
  const soundEffectEnabled = useSoundSettingsStore(
    (state) => state.soundEffectEnabled,
  );

  useEffect(() => {
    const sounds = matchSounds({
      processedEvents: processedEventsRef.current,
      latestEvents: events,
      linkState,
      soundEffectEnabled,
      meId,
      matchSeats,
      previousMatch: previousMatchRef.current,
      currentMatch: match,
      previousRemainingMs: previousRemainingMsRef.current,
      currentRemainingMs: turnRemainingMs,
      random: Math.random,
    });
    processedEventsRef.current = events;
    previousMatchRef.current = match;
    previousRemainingMsRef.current = turnRemainingMs;
    if (sounds.length > 0) {
      playSounds(sounds);
    }
  }, [
    events,
    linkState,
    soundEffectEnabled,
    meId,
    matchSeats,
    match,
    turnRemainingMs,
  ]);
}
