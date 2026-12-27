import type { MatchEvent } from "@uno/client-core";
import type { SeatPosition } from "./tableSeats";

// 牌桌动画的事件与方位纯函数（issue #19）。动画本身只用 CSS（transition /
// animation / keyframes），这里只回答两个问题：事件列表里哪些是刚到的、
// 出牌者坐在桌心的哪个方位（决定弃牌堆顶新牌从哪个方向滑入）。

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

/** 出牌者相对桌心的方位，决定弃牌堆顶新牌滑入动画的来向 */
export type DealInDirection = "left" | "right" | "top" | "bottom";

/**
 * 座位在桌心的哪个方位：取横向、纵向偏移里更大的那根轴。
 * 我的座位固定正下方，出自己牌时新顶牌从下往上滑入。
 */
export function dealInDirection(position: SeatPosition): DealInDirection {
  const dx = position.xPercent - 50;
  const dy = position.yPercent - 50;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx < 0 ? "left" : "right";
  }
  return dy < 0 ? "top" : "bottom";
}
