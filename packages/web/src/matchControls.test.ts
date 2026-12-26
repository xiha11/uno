import { describe, expect, it } from "vitest";
import type { Card, MatchView } from "@uno/client-core";
import { handCardStates, matchControls } from "./matchControls";

// 手牌样本：一张能出的数字牌、一张不能出的、一张万能牌（本任务万能牌不能出）。
const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const blue7: Card = { id: "blue-7-1", kind: "number", color: "blue", value: 7 };
const wild: Card = { id: "wild-1", kind: "wild" };
const greenSkip: Card = { id: "green-skip-1", kind: "skip", color: "green" };

// 视图样本：两人局，我是 p1；默认等待出牌、轮到我、没有合法动作。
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
      { playerId: "p1", isAi: false, handCount: 0 },
      { playerId: "p2", isAi: true, handCount: 7 },
    ],
    legalActions: [],
    ...overrides,
  };
}

describe("手牌状态", () => {
  it("轮到我、等待出牌：能出的牌 playable，其余 dimmed（万能牌不能出也算）", () => {
    const view = matchView({
      hand: [red5, blue7, wild],
      legalActions: [
        { type: "play", cardId: "red-5-1" },
        { type: "draw" },
      ],
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-1")).toBe("playable");
    expect(states.get("blue-7-1")).toBe("dimmed");
    expect(states.get("wild-1")).toBe("dimmed");
  });

  it("轮到我、等待出牌但没有能出的牌：全部 dimmed，只剩摸牌", () => {
    const view = matchView({
      hand: [blue7, wild],
      legalActions: [{ type: "draw" }],
    });
    const states = handCardStates(view, "p1");
    expect(states.get("blue-7-1")).toBe("dimmed");
    expect(states.get("wild-1")).toBe("dimmed");
  });

  it("轮到我、等待出摸到的牌：刚摸到的那张 playable，其余正常显示", () => {
    const view = matchView({
      phase: "awaiting_play_drawn",
      hand: [blue7, greenSkip],
      legalActions: [
        { type: "play_drawn", cardId: "green-skip-1" },
        { type: "keep_drawn" },
      ],
      drawnCard: greenSkip,
    });
    const states = handCardStates(view, "p1");
    expect(states.get("green-skip-1")).toBe("playable");
    expect(states.get("blue-7-1")).toBe("normal");
  });

  it("不轮到我：全部正常显示（等待出牌阶段也一样）", () => {
    const view = matchView({
      currentPlayerId: "p2",
      hand: [red5, blue7],
      legalActions: [],
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-1")).toBe("normal");
    expect(states.get("blue-7-1")).toBe("normal");
  });

  it("对局已结束：全部正常显示", () => {
    const view = matchView({
      phase: "finished",
      currentPlayerId: "p1",
      hand: [red5],
      legalActions: [],
      result: { winnerId: "p1", rankings: [{ playerId: "p1", handCount: 1 }] },
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-1")).toBe("normal");
  });
});

describe("操作区该显示什么", () => {
  it("轮到我、等待出牌：显示「摸一张」", () => {
    const view = matchView({
      legalActions: [{ type: "play", cardId: "red-5-1" }, { type: "draw" }],
    });
    expect(matchControls(view, "p1")).toEqual({ kind: "draw" });
  });

  it("轮到我、等待出摸到的牌：显示「打出这张牌」和「保留」，带上摸到的那张", () => {
    const view = matchView({
      phase: "awaiting_play_drawn",
      hand: [greenSkip],
      legalActions: [
        { type: "play_drawn", cardId: "green-skip-1" },
        { type: "keep_drawn" },
      ],
      drawnCard: greenSkip,
    });
    expect(matchControls(view, "p1")).toEqual({
      kind: "play_drawn",
      drawnCard: greenSkip,
    });
  });

  it("不轮到我：什么都不显示", () => {
    const view = matchView({ currentPlayerId: "p2" });
    expect(matchControls(view, "p1")).toEqual({ kind: "none" });
  });

  it("对局已结束：什么都不显示", () => {
    const view = matchView({
      phase: "finished",
      legalActions: [],
      result: { winnerId: "p1", rankings: [{ playerId: "p1", handCount: 1 }] },
    });
    expect(matchControls(view, "p1")).toEqual({ kind: "none" });
  });
});
