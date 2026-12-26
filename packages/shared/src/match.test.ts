import { describe, expect, it } from "vitest";
import { sortHand } from "./hand.js";
import { createMatch, getView, type MatchView } from "./match.js";

const HOUSE_RULES = { stacking: false, sevenZero: false, jumpIn: false };

function createTwoPlayerMatch() {
  return createMatch({
    seed: 1,
    houseRules: HOUSE_RULES,
    players: [
      { playerId: "p1", isAi: false },
      { playerId: "p2", isAi: false },
    ],
  });
}

/** 依次以每名玩家身份取视图；同一种子的对局完全可复现，各玩家手牌都能看到 */
function viewsForAllSeats(match: ReturnType<typeof createMatch>): MatchView[] {
  const first = getView(match, "p1");
  return first.players.map((seat) => getView(match, seat.playerId));
}

describe("创建对局", () => {
  it("每人 7 张；手牌、摸牌堆、弃牌堆合计 108 张且可见的 id 不重复", () => {
    const match = createTwoPlayerMatch();
    const views = viewsForAllSeats(match);
    const ids = new Set<string>();
    for (const view of views) {
      expect(view.hand).toHaveLength(7);
      for (const card of view.hand) {
        ids.add(card.id);
      }
    }
    const discardTop = views[0]?.discardTop;
    if (!discardTop) {
      throw new Error("视图里没有弃牌堆顶");
    }
    ids.add(discardTop.id);
    // 弃牌堆恰有顶牌一张，摸牌堆是其余的牌
    expect(views[0]?.drawPileCount).toBe(108 - 14 - 1);
    expect(ids.size).toBe(14 + 1);
  });

  it("创建后处于等待出牌阶段，当前玩家在座位列表里，当前颜色是弃牌堆顶的颜色", () => {
    const match = createTwoPlayerMatch();
    const view = getView(match, "p1");
    expect(view.phase).toBe("awaiting_play");
    const seatIds = view.players.map((seat) => seat.playerId);
    expect(seatIds).toContain(view.currentPlayerId);
    if (!("color" in view.discardTop)) {
      throw new Error("弃牌堆顶不应该是无色的万能牌");
    }
    expect(view.currentColor).toBe(view.discardTop.color);
  });

  it("视图按座位顺序给出每名玩家的张数和是否 AI", () => {
    const match = createMatch({
      seed: 1,
      houseRules: HOUSE_RULES,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "ai1", isAi: true },
        { playerId: "p2", isAi: false },
      ],
    });
    const view = getView(match, "p1");
    expect(view.players).toEqual([
      { playerId: "p1", isAi: false, handCount: 7 },
      { playerId: "ai1", isAi: true, handCount: 7 },
      { playerId: "p2", isAi: false, handCount: 7 },
    ]);
  });

  it("视图只含规定的字段，手牌已按手牌排序规则排好", () => {
    const match = createTwoPlayerMatch();
    const view = getView(match, "p1");
    expect(Object.keys(view).sort()).toEqual(
      [
        "currentColor",
        "currentPlayerId",
        "direction",
        "discardTop",
        "drawPileCount",
        "hand",
        "phase",
        "players",
      ].sort(),
    );
    expect(view.hand).toEqual(sortHand(view.hand));
  });
});
