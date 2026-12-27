import { describe, expect, it } from "vitest";
import type { MatchView } from "@uno/client-core";
import { unoBadgeSeats } from "./unoBadge";

// 视图样本：三名玩家（p1 是我、p2 真人、p3 AI），默认等待出牌、轮到我。
function matchView(overrides: Partial<MatchView>): MatchView {
  return {
    phase: "awaiting_play",
    currentPlayerId: "p1",
    direction: "forward",
    currentColor: "red",
    discardTop: { id: "red-5-1", kind: "number", color: "red", value: 5 },
    drawPileCount: 40,
    hand: [],
    players: [
      { playerId: "p1", isAi: false, handCount: 7 },
      { playerId: "p2", isAi: false, handCount: 1 },
      { playerId: "p3", isAi: true, handCount: 5 },
    ],
    legalActions: [],
    ...overrides,
  };
}

describe("只剩一张牌的 UNO 标记", () => {
  it("手牌正好 1 张的玩家显示，0 张和 2 张以上不显示", () => {
    const view = matchView({
      players: [
        { playerId: "p1", isAi: false, handCount: 1 },
        { playerId: "p2", isAi: false, handCount: 0 },
        { playerId: "p3", isAi: true, handCount: 2 },
      ],
    });
    expect(unoBadgeSeats(view)).toEqual(new Set(["p1"]));
  });

  it("我自己手牌剩 1 张也有标记（含我，集合按 playerId）", () => {
    const view = matchView({
      hand: [{ id: "red-5-1", kind: "number", color: "red", value: 5 }],
      players: [
        { playerId: "p1", isAi: false, handCount: 1 },
        { playerId: "p2", isAi: false, handCount: 3 },
        { playerId: "p3", isAi: true, handCount: 3 },
      ],
    });
    expect(unoBadgeSeats(view)).toEqual(new Set(["p1"]));
  });

  it("多个玩家同时剩 1 张：都有标记", () => {
    const view = matchView({
      players: [
        { playerId: "p1", isAi: false, handCount: 1 },
        { playerId: "p2", isAi: false, handCount: 1 },
        { playerId: "p3", isAi: true, handCount: 4 },
      ],
    });
    expect(unoBadgeSeats(view)).toEqual(new Set(["p1", "p2"]));
  });

  it("没人剩 1 张：空集合", () => {
    const view = matchView({
      players: [
        { playerId: "p1", isAi: false, handCount: 7 },
        { playerId: "p2", isAi: false, handCount: 3 },
        { playerId: "p3", isAi: true, handCount: 5 },
      ],
    });
    expect(unoBadgeSeats(view)).toEqual(new Set());
  });

  it("对局已结束：所有标记消失", () => {
    const view = matchView({
      phase: "finished",
      legalActions: [],
      result: { winnerId: "p1", rankings: [{ playerId: "p1", handCount: 1 }] },
      players: [
        { playerId: "p1", isAi: false, handCount: 1 },
        { playerId: "p2", isAi: false, handCount: 1 },
        { playerId: "p3", isAi: true, handCount: 4 },
      ],
    });
    expect(unoBadgeSeats(view)).toEqual(new Set());
  });
});
