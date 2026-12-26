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
 * 事件列表按发生顺序累积（快照逐批追加）；「再来一局」重开新对局时新列表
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
