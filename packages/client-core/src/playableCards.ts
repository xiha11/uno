import type { MatchView } from "@uno/shared";

// 「计算哪些牌可以出」（规格 284 行）：从对局视图的合法动作里收集能打出的牌。
// 纯函数，只依赖视图，不感知平台（无浏览器全局），界面层直接调用。

/**
 * 此刻能打出的手牌 id 集合：视图 legalActions 里 play（出牌）、
 * play_drawn（打出刚摸到的牌）、stack（叠加）三类动作带的 cardId。
 * 规则引擎保证这三类动作的 cardId 都在收视图玩家的手牌里；
 * 其它动作（摸牌、报/抓 UNO、选色等）不带 cardId，不进结果。
 */
export function playableCardIds(view: MatchView): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const action of view.legalActions) {
    if (
      action.type === "play" ||
      action.type === "play_drawn" ||
      action.type === "stack"
    ) {
      ids.add(action.cardId);
    }
  }
  return ids;
}
