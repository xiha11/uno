import { describe, expect, it } from "vitest";
import type { Card, MatchAction, MatchView } from "@uno/client-core";
import {
  acceptDrawControl,
  challengeControl,
  handCardStates,
  matchControls,
  shouldChooseColor,
} from "./matchControls";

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
      legalActions: [{ type: "play", cardId: "red-5-1" }, { type: "draw" }],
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

// 万能牌/+4 选色与接受摸牌的判断（issue #10）。
// 合法动作样本按引擎的固定顺序：选色是红黄绿蓝四种；接受摸牌前可能先有质疑。
const chooseColorActions = (["red", "yellow", "green", "blue"] as const).map(
  (color): MatchAction => ({ type: "choose_color", color }),
);
const acceptDrawAction = { type: "accept_draw" } as const;
const challengeAction = { type: "challenge" } as const;

describe("该不该显示颜色选择", () => {
  it("轮到我、等待选择、合法动作里有 choose_color：显示", () => {
    const view = matchView({
      phase: "awaiting_choice",
      currentColor: null,
      legalActions: [...chooseColorActions],
    });
    expect(shouldChooseColor(view, "p1")).toBe(true);
  });

  it("等待选择但不轮到我：不显示", () => {
    const view = matchView({
      phase: "awaiting_choice",
      currentColor: null,
      currentPlayerId: "p2",
      legalActions: [],
    });
    expect(shouldChooseColor(view, "p1")).toBe(false);
  });

  it("等待选择但合法动作里没有 choose_color：不显示（给之后的选换牌对象留的判断）", () => {
    const view = matchView({
      phase: "awaiting_choice",
      currentColor: null,
      legalActions: [challengeAction],
    });
    expect(shouldChooseColor(view, "p1")).toBe(false);
  });

  it("其余阶段都不显示：等待出牌", () => {
    const view = matchView({
      phase: "awaiting_play",
      legalActions: [{ type: "draw" }],
    });
    expect(shouldChooseColor(view, "p1")).toBe(false);
  });

  it("其余阶段都不显示：响应窗口", () => {
    const view = matchView({ phase: "response_window", legalActions: [] });
    expect(shouldChooseColor(view, "p1")).toBe(false);
  });

  it("其余阶段都不显示：等待摸牌回应", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 4, canChallenge: false },
      legalActions: [acceptDrawAction],
    });
    expect(shouldChooseColor(view, "p1")).toBe(false);
  });

  it("其余阶段都不显示：等待出摸到的牌", () => {
    const view = matchView({
      phase: "awaiting_play_drawn",
      hand: [greenSkip],
      legalActions: [
        { type: "play_drawn", cardId: "green-skip-1" },
        { type: "keep_drawn" },
      ],
      drawnCard: greenSkip,
    });
    expect(shouldChooseColor(view, "p1")).toBe(false);
  });

  it("其余阶段都不显示：对局已结束", () => {
    const view = matchView({
      phase: "finished",
      legalActions: [],
      result: { winnerId: "p1", rankings: [{ playerId: "p1", handCount: 1 }] },
    });
    expect(shouldChooseColor(view, "p1")).toBe(false);
  });
});

describe("该不该显示「摸 N 张」按钮", () => {
  it("轮到我、等待摸牌回应、合法动作里有 accept_draw：显示，N 取待摸张数", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 4, canChallenge: true },
      legalActions: [challengeAction, acceptDrawAction],
    });
    expect(acceptDrawControl(view, "p1")).toEqual({
      kind: "accept_draw",
      count: 4,
    });
  });

  it("张数跟随视图里的待摸张数，不是固定 4", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 2, canChallenge: false },
      legalActions: [acceptDrawAction],
    });
    expect(acceptDrawControl(view, "p1")).toEqual({
      kind: "accept_draw",
      count: 2,
    });
  });

  it("等待摸牌回应但不轮到我：不显示", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      currentPlayerId: "p2",
      pendingDraw: { count: 4, canChallenge: false },
      legalActions: [],
    });
    expect(acceptDrawControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("等待摸牌回应但视图里没有待摸信息：不显示", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      legalActions: [acceptDrawAction],
    });
    expect(acceptDrawControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("其余阶段都不显示：等待出牌", () => {
    const view = matchView({
      phase: "awaiting_play",
      legalActions: [{ type: "draw" }],
    });
    expect(acceptDrawControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("其余阶段都不显示：等待选择", () => {
    const view = matchView({
      phase: "awaiting_choice",
      currentColor: null,
      legalActions: [...chooseColorActions],
    });
    expect(acceptDrawControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("其余阶段都不显示：响应窗口", () => {
    const view = matchView({ phase: "response_window", legalActions: [] });
    expect(acceptDrawControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("其余阶段都不显示：等待出摸到的牌", () => {
    const view = matchView({
      phase: "awaiting_play_drawn",
      hand: [greenSkip],
      legalActions: [
        { type: "play_drawn", cardId: "green-skip-1" },
        { type: "keep_drawn" },
      ],
      drawnCard: greenSkip,
    });
    expect(acceptDrawControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("其余阶段都不显示：对局已结束", () => {
    const view = matchView({
      phase: "finished",
      legalActions: [],
      result: { winnerId: "p1", rankings: [{ playerId: "p1", handCount: 1 }] },
    });
    expect(acceptDrawControl(view, "p1")).toEqual({ kind: "none" });
  });
});

// 质疑按钮的显示条件（issue #11）：轮到我、等待摸牌回应、合法动作里有
// challenge、且本次摸牌可质疑（pendingDraw.canChallenge，只有被指到的玩家
// 本人是 true）。
describe("该不该显示「质疑」按钮", () => {
  it("轮到我、等待摸牌回应、可质疑：显示", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 4, canChallenge: true },
      legalActions: [challengeAction, acceptDrawAction],
    });
    expect(challengeControl(view, "p1")).toEqual({ kind: "challenge" });
  });

  it("不可质疑（canChallenge 为 false）：不显示", () => {
    // +2 造成的摸牌回应不可质疑；引擎也不会给 challenge，这里两个条件一起挡
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 2, canChallenge: false },
      legalActions: [acceptDrawAction],
    });
    expect(challengeControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("等待摸牌回应但不轮到我：不显示", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      currentPlayerId: "p2",
      pendingDraw: { count: 4, canChallenge: true },
      legalActions: [challengeAction, acceptDrawAction],
    });
    expect(challengeControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("视图里没有待摸信息：不显示", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      legalActions: [challengeAction, acceptDrawAction],
    });
    expect(challengeControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("其余阶段都不显示：等待出牌、等待选择、响应窗口、等待出摸到的牌、已结束", () => {
    const phases: Array<Partial<MatchView>> = [
      { phase: "awaiting_play", legalActions: [{ type: "draw" }] },
      {
        phase: "awaiting_choice",
        currentColor: null,
        legalActions: [...chooseColorActions],
      },
      { phase: "response_window", legalActions: [{ type: "call_uno" }] },
      {
        phase: "awaiting_play_drawn",
        hand: [greenSkip],
        legalActions: [
          { type: "play_drawn", cardId: "green-skip-1" },
          { type: "keep_drawn" },
        ],
        drawnCard: greenSkip,
      },
      {
        phase: "finished",
        legalActions: [],
        result: {
          winnerId: "p1",
          rankings: [{ playerId: "p1", handCount: 1 }],
        },
      },
    ];
    for (const overrides of phases) {
      expect(challengeControl(matchView(overrides), "p1")).toEqual({
        kind: "none",
      });
    }
  });
});
