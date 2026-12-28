import { useEffect, useRef, useState } from "react";
import type { Card, MatchEvent, MatchView } from "@uno/client-core";
import {
  consumeEvents,
  dealInDirection,
  drawnCardIds,
} from "./matchAnimations";
import type { DealInDirection } from "./matchAnimations";
import type { TableLayout } from "./tableLayout";

// 发牌动画的总时长（每张错开 70ms + 单张 0.45s，见样式），播完后由定时器摘掉动画类，
// 之后摸进手牌的牌不再播飞入动画；上限 1.5 秒（issue #19）
const DEAL_ANIMATION_MS = 1200;
// 我出的那张牌在手牌区保留退出占位的时长（动画 0.35s，稍长留出余量）
const LEAVING_CARD_MS = 400;

/** 我刚出的那张牌：按它在上一份手牌里的位置留一个淡出占位 */
export interface LeavingCard {
  card: Card;
  index: number;
}

/** 我刚摸进手牌的牌（摸牌飞入动画）：这一轮新进的牌 id 与纪元数（每摸一次加一） */
export interface DrawnFly {
  cardIds: ReadonlyArray<string>;
  epoch: number;
}

// 对局的四个动画（MatchTable 拆分第一段）：动画状态、两个 ref 和动画计时都
// 在 hook 里，返回动画状态给调用处渲染。都由快照附带的对局事件触发，本身只用
// CSS（样式见 MatchTable.module.css）；初始值按挂载时事件列表里已有的动画事件
// 取，避免开局挂载后先渲染一帧没有动画的手牌再重播。
// 注意 hook 内部的 effect 顺序：事件分发在前，「记上一份手牌」必须声明在它
// 之后（那边要用旧的这份手牌），搬动时不得调换。
export function useMatchAnimations(
  match: MatchView,
  events: ReadonlyArray<MatchEvent> | undefined,
  meId: string,
  // 牌桌布局（MatchTable 量框后算出）：出牌者落在哪条边由 seatSlots 给出
  // （座位落边只跟对手数与方向有关、与框尺寸无关，量不到尺寸的空壳帧同样正确）
  layout: TableLayout,
) {
  // 发牌：对局开始（match_started）时我的手牌从摸牌堆方向依次飞入；播完由
  // 定时器摘掉动画类，之后摸进手牌的牌不再重播
  const [dealing, setDealing] = useState(
    () => events?.some((event) => event.type === "match_started") ?? false,
  );
  // 出牌：弃牌堆顶新牌从出牌者的方向滑入落定，played 每来一次换一次 key 重挂载重播；
  // playedFrom 记录最近一次出牌者坐的方位
  const [playedEpoch, setPlayedEpoch] = useState(0);
  const [playedFrom, setPlayedFrom] = useState<DealInDirection>("bottom");
  // 方向反转：direction_reversed 事件让箭头翻转一次，同样换 key 重播；
  // 开局首张是反转牌时挂载即播（初始事件列表里就有这条）
  const [flipEpoch, setFlipEpoch] = useState(() =>
    events?.some((event) => event.type === "direction_reversed") ? 1 : 0,
  );
  // 我出的那张牌：按它原来的位置在手牌区留一个淡出占位，播完移除
  const [leavingCard, setLeavingCard] = useState<LeavingCard | undefined>(
    undefined,
  );
  // 我刚摸进手牌的牌（ticket #30 摸牌飞入）：批次里有我摸牌（drew）的事件
  // 时，与上一份手牌比较，把这一轮新进的牌 id 记下并加纪元数（每摸一次加一），
  // HandRow 让这几张牌从摸牌堆中心飞进手牌（约 0.3s，见 HandRow.module.css
  // 的 fly-in）。不能出的牌摸到手回合直接结束、match.drawnCard 从不出现，
  // 所以触发靠「我摸了牌」的事件事实，不靠 drawnCard。重连、重挂载不重播：
  // 挂载时 consumedEventsRef 初始就指向挂载时的事件列表，之前发生的摸牌
  // 不算新到的批次；开局挂载也不播（发牌动画管开局的手牌飞入）。
  const [drawnFly, setDrawnFly] = useState<DrawnFly | undefined>(undefined);
  // 已处理完的事件列表：事件到达时用它算「刚到的」部分；挂载时的触发由上面的
  // 初始值负责，这里从空比起会重复触发，所以初始就指向挂载时的事件列表
  const consumedEventsRef = useRef<ReadonlyArray<MatchEvent> | undefined>(
    events,
  );
  // 上一份手牌：判断我出的牌原来在手牌区的位置
  const previousHandRef = useRef<ReadonlyArray<Card>>(match.hand);
  // 我的座位下标不在座位列表时（正常不会发生）按 0 处理，保证换算拿到合法输入
  const myIndexRaw = match.players.findIndex((seat) => seat.playerId === meId);
  const myIndex = myIndexRaw < 0 ? 0 : myIndexRaw;

  // 事件到达：把刚到的部分分发给三个动画（发牌、出牌、方向反转）
  useEffect(() => {
    if (events === undefined) {
      return;
    }
    const { incoming, consumed } = consumeEvents(
      consumedEventsRef.current,
      events,
    );
    consumedEventsRef.current = consumed;
    if (incoming.length === 0) {
      return;
    }
    if (incoming.some((event) => event.type === "match_started")) {
      setDealing(true);
    }
    if (incoming.some((event) => event.type === "direction_reversed")) {
      setFlipEpoch((epoch) => epoch + 1);
    }
    const playedEvents = incoming.filter(
      (event): event is Extract<MatchEvent, { type: "played" }> =>
        event.type === "played",
    );
    // 我摸了牌（摸 1 张或 accept_draw 摸 N 张）：这一轮新进手牌的牌飞入
    // （与上一份手牌比较，纯函数见 matchAnimations.drawnCardIds；此时
    // previousHandRef 还是上一份手牌——记手牌的 effect 声明在本 effect 之后）
    const ids = drawnCardIds(
      incoming,
      meId,
      previousHandRef.current,
      match.hand,
    );
    if (ids.length > 0) {
      setDrawnFly((previous) => ({
        cardIds: ids,
        epoch: (previous?.epoch ?? 0) + 1,
      }));
    }
    if (playedEvents.length === 0) {
      return;
    }
    setPlayedEpoch((epoch) => epoch + 1);
    const lastPlayed = playedEvents.at(-1);
    if (lastPlayed === undefined) {
      return;
    }
    // 出牌者座位的边决定新顶牌滑入的来向（issue #25）：出牌者是我的下家第
    // 几个 → seatSlots 对应项的边；我自己出牌时固定从下方滑入
    const seatIndex = match.players.findIndex(
      (seat) => seat.playerId === lastPlayed.playerId,
    );
    if (seatIndex >= 0) {
      if (seatIndex === myIndex) {
        setPlayedFrom(dealInDirection("my"));
      } else {
        const playerCount = match.players.length;
        const order =
          (((seatIndex - myIndex - 1) % playerCount) + playerCount) %
          playerCount;
        const slot = layout.seatSlots[order];
        if (slot !== undefined) {
          setPlayedFrom(dealInDirection(slot.side));
        }
      }
    }
    // 我自己出的牌：按它在上一份手牌里的位置留退出占位
    const mine = playedEvents.filter((event) => event.playerId === meId).at(-1);
    if (mine !== undefined) {
      const index = previousHandRef.current.findIndex(
        (card) => card.id === mine.card.id,
      );
      if (index >= 0) {
        setLeavingCard({ card: mine.card, index });
      }
    }
  }, [events, meId, myIndex, match.players, match.hand, layout]);

  // 发牌动画播完摘掉动画类
  useEffect(() => {
    if (!dealing) {
      return;
    }
    const timer = window.setTimeout(() => setDealing(false), DEAL_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [dealing]);

  // 退出占位播完移除
  useEffect(() => {
    if (leavingCard === undefined) {
      return;
    }
    const timer = window.setTimeout(
      () => setLeavingCard(undefined),
      LEAVING_CARD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [leavingCard]);

  // 手牌变化后记录下来，供下一次 played / drew 检测上一份手牌（被出的牌的
  // 原位置、刚摸进的牌）；必须声明在事件分发 effect 之后，那边要用旧的这份手牌
  useEffect(() => {
    previousHandRef.current = match.hand;
  }, [match.hand]);

  return {
    dealing,
    playedEpoch,
    playedFrom,
    flipEpoch,
    leavingCard,
    drawnFly,
  };
}
