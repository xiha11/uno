import type { MatchView } from "@uno/client-core";

// 只剩一张牌的 UNO 标记（issue #13 展示项）：手牌正好剩 1 张的玩家在
// 座位块上显示「UNO」标记；我自己也有。对局已经结束后对局数据定格，
// 标记不再有意义，全部消失。

/**
 * 要显示「只剩一张」标记的玩家 id 集合：手牌正好 1 张的座位（含我自己，
 * 视图里我的 handCount 与手牌一致）。
 * 对局已结束（phase finished）时返回空集合——结算页之外牌桌上的标记全部消失。
 */
export function unoBadgeSeats(match: MatchView): ReadonlySet<string> {
  if (match.phase === "finished") {
    return new Set();
  }
  const seats = new Set<string>();
  for (const seat of match.players) {
    if (seat.handCount === 1) {
      seats.add(seat.playerId);
    }
  }
  return seats;
}
