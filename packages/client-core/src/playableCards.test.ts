import { describe, expect, it } from "vitest";
import type { MatchView } from "@uno/shared";
import { playableCardIds } from "./playableCards.js";

// 视图样本：字段值只要满足类型即可，本函数只读 legalActions。
function matchView(overrides: Partial<MatchView>): MatchView {
  return {
    phase: "awaiting_play",
    currentPlayerId: "p1",
    direction: "forward",
    currentColor: "red",
    discardTop: { id: "red-5-1", kind: "number", color: "red", value: 5 },
    drawPileCount: 40,
    hand: [],
    players: [{ playerId: "p1", isAi: false, handCount: 0 }],
    legalActions: [],
    ...overrides,
  };
}

describe("playableCardIds", () => {
  it("play 动作带的 cardId 在结果里", () => {
    const view = matchView({
      legalActions: [{ type: "play", cardId: "red-5-1" }, { type: "draw" }],
    });
    expect(playableCardIds(view)).toEqual(new Set(["red-5-1"]));
  });

  it("play_drawn 动作带的 cardId 在结果里", () => {
    const view = matchView({
      phase: "awaiting_play_drawn",
      legalActions: [
        { type: "play_drawn", cardId: "green-skip-1" },
        { type: "keep_drawn" },
      ],
    });
    expect(playableCardIds(view)).toEqual(new Set(["green-skip-1"]));
  });

  it("stack 动作带的 cardId 在结果里", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      legalActions: [
        { type: "stack", cardId: "red-draw_two-1" },
        { type: "challenge" },
        { type: "accept_draw" },
      ],
    });
    expect(playableCardIds(view)).toEqual(new Set(["red-draw_two-1"]));
  });

  it("不在合法动作里的牌不在结果里；三类之外的合法动作也不贡献", () => {
    const view = matchView({
      legalActions: [
        { type: "play", cardId: "red-5-1" },
        { type: "call_uno" },
        { type: "catch_uno", targetPlayerId: "p2" },
        { type: "choose_color", color: "blue" },
      ],
    });
    expect(playableCardIds(view)).toEqual(new Set(["red-5-1"]));
  });
});
