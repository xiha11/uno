import type { Card, MatchEvent } from "@uno/client-core";
import type { TableSeatSide } from "./tableLayout";

// 牌桌动画的事件与方位纯函数（issue #19；issue #25 起出牌来向按座位边）。
// 动画本身只用 CSS（transition / animation / keyframes），这里只回答两个
// 问题：事件列表里哪些是刚到的、出牌者座位的边对应滑入动画的哪个来向。

function sameEvent(a: MatchEvent, b: MatchEvent): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 事件列表里刚到的部分：本次列表相对上一次新增的事件，按发生顺序。
 * 事件列表按发生顺序累积（快照逐批追加）；「再来一局」开始新对局时新列表
 * 不接在旧列表后面——按最长公共前缀找分叉点，分叉之后的全算新到的。
 * 事件都是纯数据，按值比较。两份入参都不修改。
 */
export function incomingEvents(
  previous: ReadonlyArray<MatchEvent>,
  current: ReadonlyArray<MatchEvent>,
): ReadonlyArray<MatchEvent> {
  const shared = Math.min(previous.length, current.length);
  let prefix = 0;
  while (prefix < shared && sameEvent(previous[prefix], current[prefix])) {
    prefix += 1;
  }
  return current.slice(prefix);
}

/**
 * 消费事件列表（纯函数）：已消费列表 + 最新列表 → 刚到的批次与推进后的已消费列表。
 * 牌桌与最近动作提示都持有已消费列表（useRef）：事件列表每次变化调用一次，
 * 先分发返回的 incoming，再把返回的 consumed 存回 ref。events 还没到
 * （undefined）视为还没有列表、批次为空；两个入参都不修改。
 */
export function consumeEvents(
  consumed: ReadonlyArray<MatchEvent> | undefined,
  events: ReadonlyArray<MatchEvent> | undefined,
): {
  incoming: ReadonlyArray<MatchEvent>;
  consumed: ReadonlyArray<MatchEvent>;
} {
  const current = events ?? [];
  return {
    incoming: incomingEvents(consumed ?? [], current),
    consumed: current,
  };
}

/**
 * 这一批事件里有没有开局事件（match_started，前端修复五）：有的话是
 * 「开始新对局」——上一局残留的东西（被拒错误等）要清掉。空批次不是。
 */
export function startsNewMatch(batch: ReadonlyArray<MatchEvent>): boolean {
  return batch.some((event) => event.type === "match_started");
}

/**
 * 事件列表（累积）换成新的一份后，刚到的批次是否开始新对局：批次里有没有
 * 开局事件（match_started）。事件列表按发生顺序累积、一直带着本局开头的
 * match_started，直接对整份列表判断会让每一批都算「新对局」——上一局残留
 * 的东西（被拒错误等）会在下一个人的行动时就清掉（前端修复六）。
 * previous 是上一份已处理过的列表（还没收到过传 undefined）；「刚到的批次」
 * 用 consumeEvents 的公共前缀算，两份入参都不修改。
 */
export function startsNewMatchSince(
  previous: ReadonlyArray<MatchEvent> | undefined,
  current: ReadonlyArray<MatchEvent> | undefined,
): boolean {
  return startsNewMatch(consumeEvents(previous, current).incoming);
}

/** 出牌者座位的边对应的方向，决定弃牌堆顶新牌滑入动画的来向 */
export type DealInDirection = "left" | "right" | "top" | "bottom";

/**
 * 我刚摸进手牌的牌 id（按当前手牌的顺序）：这一批事件里有我摸牌（drew，
 * 摸 1 张与摸 N 张的 accept_draw 都是一条事件）时，当前手牌相对上一份
 * 新进的牌；批次里没有我摸牌、或手牌没有多出新牌时返回空。重连、重挂载
 * 不重播由调用方保证（挂载时已有的事件不算新到的批次）。三份入参都不修改。
 */
export function drawnCardIds(
  batch: ReadonlyArray<MatchEvent>,
  meId: string,
  previousHand: ReadonlyArray<Card>,
  currentHand: ReadonlyArray<Card>,
): ReadonlyArray<string> {
  const iDrew = batch.some(
    (event) => event.type === "drew" && event.playerId === meId,
  );
  if (!iDrew) {
    return [];
  }
  const previousIds = new Set(previousHand.map((card) => card.id));
  return currentHand
    .filter((card) => !previousIds.has(card.id))
    .map((card) => card.id);
}

/**
 * 出牌者座位的边 → 新顶牌滑入的来向（issue #25：方向跟出牌者座位所在的边）。
 * 对手按固定槽位所在的边（上 / 左 / 右）滑入；
 * 我自己出牌时（座位的边记作 "my"）新顶牌从下往上滑入。
 * 边名与来向一一对应：top→top、left→left、right→right。
 */
export function dealInDirection(side: TableSeatSide | "my"): DealInDirection {
  return side === "my" ? "bottom" : side;
}
