import { describe, expect, it } from "vitest";
import type { Card, MatchAction, MatchView } from "@uno/client-core";
import {
  acceptDrawControl,
  callUnoControl,
  catchUnoControl,
  challengeControl,
  challengeHint,
  handCardStates,
  matchControls,
  responseWindowHint,
  shouldChooseColor,
  stackBlockedHint,
  swapTargetControl,
  turnBadge,
} from "./matchControls";

// 手牌样本：一张能出的数字牌、一张不能出的、一张万能牌（本任务万能牌不能出）。
const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const blue7: Card = { id: "blue-7-1", kind: "number", color: "blue", value: 7 };
const wild: Card = { id: "wild-1", kind: "wild" };
const greenSkip: Card = { id: "green-skip-1", kind: "skip", color: "green" };
// 叠加用样本：+2 与 +4（issue #14）。
const redDrawTwo: Card = {
  id: "red-draw_two-1",
  kind: "draw_two",
  color: "red",
};
const blueDrawTwo: Card = {
  id: "blue-draw_two-2",
  kind: "draw_two",
  color: "blue",
};
const wildDrawFour: Card = { id: "wild_draw_four-1", kind: "wild_draw_four" };

// 视图样本：两名玩家，我是 p1；默认等待出牌、轮到我、没有合法动作。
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

// 叠加房规的手牌高亮（issue #14）：等待摸牌回应阶段能接的 +2/+4 按可出的牌高亮。
describe("叠加房规的手牌状态", () => {
  const plusTwoTop: Card = {
    id: "green-draw_two-3",
    kind: "draw_two",
    color: "green",
  };
  const stackActions: MatchAction[] = [
    { type: "stack", cardId: "red-draw_two-1" },
    { type: "stack", cardId: "blue-draw_two-2" },
    { type: "accept_draw" },
  ];

  it("轮到我、等待摸牌回应、叠加开启：能接的牌 playable，其余 dimmed", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      discardTop: plusTwoTop,
      pendingDraw: { count: 4, canChallenge: false },
      hand: [redDrawTwo, blueDrawTwo, wild],
      legalActions: stackActions,
    });
    const states = handCardStates(view, "p1", { stacking: true });
    expect(states.get("red-draw_two-1")).toBe("playable");
    expect(states.get("blue-draw_two-2")).toBe("playable");
    expect(states.get("wild-1")).toBe("dimmed");
  });

  it("叠加开启但接不上的牌也 dimmed（顶牌 +2 时手里的 +4）", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      discardTop: plusTwoTop,
      pendingDraw: { count: 2, canChallenge: false },
      hand: [redDrawTwo, wildDrawFour],
      legalActions: [
        { type: "stack", cardId: "red-draw_two-1" },
        { type: "accept_draw" },
      ],
    });
    const states = handCardStates(view, "p1", { stacking: true });
    expect(states.get("red-draw_two-1")).toBe("playable");
    expect(states.get("wild_draw_four-1")).toBe("dimmed");
  });

  it("叠加开启但一张也接不上：全部 dimmed（只剩接受摸牌）", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      discardTop: plusTwoTop,
      pendingDraw: { count: 6, canChallenge: false },
      hand: [wildDrawFour, wild],
      legalActions: [acceptDrawAction],
    });
    const states = handCardStates(view, "p1", { stacking: true });
    expect(states.get("wild_draw_four-1")).toBe("dimmed");
    expect(states.get("wild-1")).toBe("dimmed");
  });

  it("房规关闭：等待摸牌回应没有牌因叠加而可点（全部正常显示）", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 4, canChallenge: true },
      hand: [redDrawTwo, wildDrawFour],
      legalActions: [challengeAction, acceptDrawAction],
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-draw_two-1")).toBe("normal");
    expect(states.get("wild_draw_four-1")).toBe("normal");
  });

  it("不轮到我：叠加开启也不高亮（全部正常显示）", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      currentPlayerId: "p2",
      pendingDraw: { count: 4, canChallenge: false },
      hand: [redDrawTwo],
      legalActions: [],
    });
    const states = handCardStates(view, "p1", { stacking: true });
    expect(states.get("red-draw_two-1")).toBe("normal");
  });
});

describe("操作区该显示什么", () => {
  it("轮到我、等待出牌：返回 draw（摸牌堆可点）", () => {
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

  it("叠加链上的累计张数照样显示（+4 再接 +2 到累计 6）", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 6, canChallenge: false },
      legalActions: [acceptDrawAction],
    });
    expect(acceptDrawControl(view, "p1")).toEqual({
      kind: "accept_draw",
      count: 6,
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

// 质疑按钮旁的说明（规格用户故事 52）：被 +4 指到的玩家要先想清楚——质疑
// 只能作为第一个动作。说明跟着按钮走：能质疑时显示，其余情况不显示。
describe("质疑按钮旁的说明", () => {
  it("可以质疑时：显示「质疑只能作为你的第一个动作」", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 4, canChallenge: true },
      legalActions: [challengeAction, acceptDrawAction],
    });
    expect(challengeHint(view, "p1")).toBe("质疑只能作为你的第一个动作");
  });

  it("不可质疑、不轮到我等其余情况：不显示", () => {
    const notChallengeable = matchView({
      phase: "awaiting_draw_response",
      pendingDraw: { count: 2, canChallenge: false },
      legalActions: [acceptDrawAction],
    });
    expect(challengeHint(notChallengeable, "p1")).toBeUndefined();
    const notMyTurn = matchView({
      phase: "awaiting_draw_response",
      currentPlayerId: "p2",
      pendingDraw: { count: 4, canChallenge: true },
      legalActions: [challengeAction, acceptDrawAction],
    });
    expect(challengeHint(notMyTurn, "p1")).toBeUndefined();
    const otherPhase = matchView({
      phase: "awaiting_play",
      legalActions: [{ type: "draw" }],
    });
    expect(challengeHint(otherPhase, "p1")).toBeUndefined();
  });
});

// 响应窗口（issue #16 跳牌）：窗口是出牌者的（currentPlayerId 是窗口出牌者），
// 我的 legalActions 里只有能跳的牌的 play（和 catch_uno）。样本里弃牌堆顶是
// red5，手里另一张同色同数字的牌能跳。
const red5Jump: Card = {
  id: "red-5-2",
  kind: "number",
  color: "red",
  value: 5,
};
const red5Third: Card = {
  id: "red-5-3",
  kind: "number",
  color: "red",
  value: 5,
};
const catchUnoAction: MatchAction = { type: "catch_uno", targetPlayerId: "p2" };

// 窗口视图样本：跳牌窗口开着，出牌者是 p2；默认我不能跳（只有抓 UNO 动作）。
function windowView(overrides: Partial<MatchView>): MatchView {
  return matchView({
    phase: "response_window",
    currentPlayerId: "p2",
    discardTop: red5,
    legalActions: [catchUnoAction],
    responseWindow: {
      playerId: "p2",
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    },
    ...overrides,
  });
}

describe("响应窗口期间的手牌状态", () => {
  it("窗口可跳、我的 legalActions 里有 play：能跳的牌 playable，其余 dimmed", () => {
    const view = windowView({
      hand: [red5Jump, blue7, wild],
      legalActions: [{ type: "play", cardId: "red-5-2" }, catchUnoAction],
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-2")).toBe("playable");
    expect(states.get("blue-7-1")).toBe("dimmed");
    expect(states.get("wild-1")).toBe("dimmed");
  });

  it("窗口可跳、两张牌都能跳：两张都 playable", () => {
    const view = windowView({
      hand: [red5Jump, red5Third, wild],
      legalActions: [
        { type: "play", cardId: "red-5-2" },
        { type: "play", cardId: "red-5-3" },
        catchUnoAction,
      ],
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-2")).toBe("playable");
    expect(states.get("red-5-3")).toBe("playable");
    expect(states.get("wild-1")).toBe("dimmed");
  });

  it("窗口可跳但我不能跳（只有抓 UNO 动作）：全部正常显示", () => {
    const view = windowView({ hand: [red5Jump, blue7] });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-2")).toBe("normal");
    expect(states.get("blue-7-1")).toBe("normal");
  });

  it("窗口不可跳（jumpIn 为 false，比如有 UNO 要报的响应窗口）：全部正常显示", () => {
    const view = windowView({
      hand: [red5Jump, blue7],
      responseWindow: {
        playerId: "p2",
        unoCalled: false,
        jumpIn: false,
        unoPending: true,
      },
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-2")).toBe("normal");
    expect(states.get("blue-7-1")).toBe("normal");
  });

  it("我是窗口出牌者（legalActions 是 call_uno）：全部正常显示", () => {
    const view = windowView({
      currentPlayerId: "p1",
      hand: [red5Jump, blue7],
      legalActions: [{ type: "call_uno" }],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: true,
        unoPending: true,
      },
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-2")).toBe("normal");
    expect(states.get("blue-7-1")).toBe("normal");
  });

  it("不在窗口时和原来一样：等待出牌阶段照旧高亮能出的牌", () => {
    const view = matchView({
      hand: [red5, blue7, wild],
      legalActions: [{ type: "play", cardId: "red-5-1" }, { type: "draw" }],
    });
    const states = handCardStates(view, "p1");
    expect(states.get("red-5-1")).toBe("playable");
    expect(states.get("blue-7-1")).toBe("dimmed");
    expect(states.get("wild-1")).toBe("dimmed");
  });
});

describe("响应窗口期间的等待提示", () => {
  it("我能跳：提示点高亮的牌抢先打出", () => {
    const view = windowView({
      legalActions: [{ type: "play", cardId: "red-5-2" }, catchUnoAction],
    });
    expect(responseWindowHint(view, "p1")).toBe("可以跳牌！点高亮的牌抢先打出");
  });

  it("我不能跳、也不是这次窗口的出牌者：提示等响应窗口结束（不提有几名真人）", () => {
    const view = windowView({});
    expect(responseWindowHint(view, "p1")).toBe("等待响应窗口结束…");
  });

  it("我是这次窗口的出牌者、报 UNO 按钮可用：只提示等待回应，不再预告按钮", () => {
    const view = windowView({
      currentPlayerId: "p1",
      legalActions: [{ type: "call_uno" }],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: true,
        unoPending: true,
      },
    });
    expect(responseWindowHint(view, "p1")).toBe("等待其他玩家回应…");
  });

  it("我是这次窗口的出牌者、已报过 UNO：只提示等待回应", () => {
    const view = windowView({
      currentPlayerId: "p1",
      legalActions: [],
      responseWindow: {
        playerId: "p1",
        unoCalled: true,
        jumpIn: true,
        unoPending: true,
      },
    });
    expect(responseWindowHint(view, "p1")).toBe("等待其他玩家回应…");
  });

  it("我是出牌者、不是有 UNO 要报的响应窗口（7/0 换牌后的跳牌窗口，unoPending 为 false）：提示不带报 UNO 后缀", () => {
    const view = windowView({
      currentPlayerId: "p1",
      legalActions: [],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: true,
        unoPending: false,
      },
    });
    expect(responseWindowHint(view, "p1")).toBe("等待其他玩家回应…");
  });

  it("不在窗口：不显示提示", () => {
    expect(
      responseWindowHint(matchView({ currentPlayerId: "p2" }), "p1"),
    ).toBeUndefined();
    expect(
      responseWindowHint(matchView({ currentPlayerId: "p1" }), "p1"),
    ).toBeUndefined();
  });

  it("窗口不可跳（有 UNO 要报的响应窗口，jumpIn 为 false）：不显示提示，包括我是出牌者", () => {
    const others = windowView({
      responseWindow: {
        playerId: "p2",
        unoCalled: false,
        jumpIn: false,
        unoPending: true,
      },
    });
    expect(responseWindowHint(others, "p1")).toBeUndefined();
    const me = windowView({
      currentPlayerId: "p1",
      legalActions: [{ type: "call_uno" }],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: false,
        unoPending: true,
      },
    });
    expect(responseWindowHint(me, "p1")).toBeUndefined();
  });
});

// 报 UNO 与抓 UNO 按钮（issue #13）：有 UNO 要报的响应窗口（unoPending 为 true）
// 期间，我是窗口出牌者且还没报 → 显示「UNO!」；我不是出牌者且他还没报 → 显示
// 「抓 UNO」。与跳牌互不排斥：可跳的响应窗口里手牌照常高亮、抓 UNO 照常显示。
const callUnoAction: MatchAction = { type: "call_uno" };

// 有 UNO 要报的响应窗口视图样本：不可跳（jumpIn false），出牌者是 p2，
// 还没报 UNO。等价于打出倒数第二张数字牌/功能牌且跳牌房规关闭的窗口。
function unoWindowView(overrides: Partial<MatchView>): MatchView {
  return windowView({
    responseWindow: {
      playerId: "p2",
      unoCalled: false,
      jumpIn: false,
      unoPending: true,
    },
    ...overrides,
  });
}

describe("该不该显示「UNO!」按钮", () => {
  it("我是窗口出牌者、有 UNO 要报的响应窗口、还没报：显示（窗口不可跳也一样）", () => {
    const view = unoWindowView({
      currentPlayerId: "p1",
      legalActions: [callUnoAction],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: false,
        unoPending: true,
      },
    });
    expect(callUnoControl(view, "p1")).toEqual({ kind: "call_uno" });
  });

  it("我是窗口出牌者、窗口可跳（跳牌与报 UNO 同窗）：显示", () => {
    const view = unoWindowView({
      currentPlayerId: "p1",
      legalActions: [callUnoAction],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: true,
        unoPending: true,
      },
    });
    expect(callUnoControl(view, "p1")).toEqual({ kind: "call_uno" });
  });

  it("已经报过 UNO：不显示", () => {
    const view = unoWindowView({
      currentPlayerId: "p1",
      legalActions: [],
      responseWindow: {
        playerId: "p1",
        unoCalled: true,
        jumpIn: false,
        unoPending: true,
      },
    });
    expect(callUnoControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("不是有 UNO 要报的响应窗口（unoPending 为 false，如换牌后的跳牌窗口）：不显示", () => {
    const view = windowView({
      currentPlayerId: "p1",
      legalActions: [],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: true,
        unoPending: false,
      },
    });
    expect(callUnoControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("我不是这次窗口的出牌者：不显示（该显示抓 UNO）", () => {
    expect(callUnoControl(unoWindowView({}), "p1")).toEqual({ kind: "none" });
  });

  it("不在响应窗口：不显示", () => {
    const waiting = matchView({
      legalActions: [{ type: "draw" }],
    });
    expect(callUnoControl(waiting, "p1")).toEqual({ kind: "none" });
    const finished = matchView({
      phase: "finished",
      legalActions: [],
      result: { winnerId: "p1", rankings: [{ playerId: "p1", handCount: 1 }] },
    });
    expect(callUnoControl(finished, "p1")).toEqual({ kind: "none" });
  });
});

describe("该不该显示「抓 UNO」按钮", () => {
  it("有 UNO 要报的响应窗口、我不是出牌者、他还没报：显示，目标是出牌者", () => {
    expect(catchUnoControl(unoWindowView({}), "p1")).toEqual({
      kind: "catch_uno",
      targetPlayerId: "p2",
    });
  });

  it("有 UNO 要报且窗口可跳：显示，且手牌照常按跳牌高亮（两者不互斥）", () => {
    const view = unoWindowView({
      hand: [red5Jump],
      legalActions: [{ type: "play", cardId: "red-5-2" }, catchUnoAction],
      responseWindow: {
        playerId: "p2",
        unoCalled: false,
        jumpIn: true,
        unoPending: true,
      },
    });
    expect(catchUnoControl(view, "p1")).toEqual({
      kind: "catch_uno",
      targetPlayerId: "p2",
    });
    expect(handCardStates(view, "p1").get("red-5-2")).toBe("playable");
  });

  it("出牌者已经报过 UNO：不显示", () => {
    const view = unoWindowView({
      responseWindow: {
        playerId: "p2",
        unoCalled: true,
        jumpIn: false,
        unoPending: true,
      },
    });
    expect(catchUnoControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("不是有 UNO 要报的响应窗口（unoPending 为 false）：不显示", () => {
    // 默认 windowView 就是这样的窗口（跳牌窗口、没人需要报 UNO）
    expect(catchUnoControl(windowView({}), "p1")).toEqual({ kind: "none" });
  });

  it("我是这次窗口的出牌者：不显示（该显示 UNO! 按钮）", () => {
    const view = unoWindowView({
      currentPlayerId: "p1",
      legalActions: [callUnoAction],
      responseWindow: {
        playerId: "p1",
        unoCalled: false,
        jumpIn: false,
        unoPending: true,
      },
    });
    expect(catchUnoControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("不在响应窗口：两个按钮都不出现", () => {
    const waiting = matchView({
      legalActions: [{ type: "draw" }],
    });
    expect(catchUnoControl(waiting, "p1")).toEqual({ kind: "none" });
    expect(callUnoControl(waiting, "p1")).toEqual({ kind: "none" });
  });
});

// 7/0 换牌的选对象弹层（issue #15）：轮到我、等待选择、pendingChoice 是
// swap_target 时显示。候选是其它每个玩家（排除自己、保持座位顺序），
// 选颜色（kind 为 color）仍走选色弹层，两者互斥。
describe("该不该显示换牌对象弹层", () => {
  const threePlayers: MatchView["players"] = [
    { playerId: "p1", isAi: false, handCount: 2 },
    { playerId: "p2", isAi: true, handCount: 5 },
    { playerId: "p3", isAi: true, handCount: 7 },
  ];
  const swapActions: MatchAction[] = [
    { type: "choose_swap_target", targetPlayerId: "p2" },
  ];

  it("轮到我、等待选择、选的是换牌对象：显示，候选排除自己、按座位顺序，带手牌张数", () => {
    const view = matchView({
      phase: "awaiting_choice",
      players: threePlayers,
      legalActions: swapActions,
      pendingChoice: { kind: "swap_target" },
    });
    expect(swapTargetControl(view, "p1")).toEqual({
      kind: "swap_target",
      choices: [
        { playerId: "p2", handCount: 5 },
        { playerId: "p3", handCount: 7 },
      ],
    });
  });

  it("等待选择但选的是颜色：不显示（颜色仍走选色弹层，两者互斥）", () => {
    const colorView = matchView({
      phase: "awaiting_choice",
      currentColor: null,
      legalActions: [...chooseColorActions],
      pendingChoice: { kind: "color" },
    });
    expect(swapTargetControl(colorView, "p1")).toEqual({ kind: "none" });
    expect(shouldChooseColor(colorView, "p1")).toBe(true);

    const swapView = matchView({
      phase: "awaiting_choice",
      legalActions: swapActions,
      pendingChoice: { kind: "swap_target" },
    });
    expect(shouldChooseColor(swapView, "p1")).toBe(false);
    expect(swapTargetControl(swapView, "p1").kind).toBe("swap_target");
  });

  it("等待选择但不轮到我：不显示", () => {
    const view = matchView({
      phase: "awaiting_choice",
      currentPlayerId: "p2",
      legalActions: [],
      pendingChoice: { kind: "swap_target" },
    });
    expect(swapTargetControl(view, "p1")).toEqual({ kind: "none" });
  });

  it("其余阶段都不显示：等待出牌、响应窗口、对局已结束", () => {
    const phases: Array<Partial<MatchView>> = [
      { phase: "awaiting_play", legalActions: [{ type: "draw" }] },
      {
        phase: "response_window",
        legalActions: [callUnoAction],
        responseWindow: {
          playerId: "p1",
          unoCalled: false,
          jumpIn: false,
          unoPending: true,
        },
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
      expect(swapTargetControl(matchView(overrides), "p1")).toEqual({
        kind: "none",
      });
    }
  });

  it("等待选择但视图里没有 pendingChoice：不显示", () => {
    const view = matchView({
      phase: "awaiting_choice",
      legalActions: swapActions,
    });
    expect(swapTargetControl(view, "p1")).toEqual({ kind: "none" });
  });
});

// 叠加接不上时的原因提示（issue #14）：顶牌 +4、手里有 +2 没有 +4 时解释
// 为什么 +2 接不上。夹具视图的 legalActions 和手牌都是手工构造的，
// 不依赖引擎当前的叠加配对（引擎修好前后这些用例都成立）。
describe("叠加接不上时的提示", () => {
  const plusFourTop: Card = { id: "wild_draw_four-2", kind: "wild_draw_four" };

  it("轮到我、叠加开启、顶牌 +4、手里有 +2 没有 +4：提示「+2 不能叠在 +4 上」", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      discardTop: plusFourTop,
      pendingDraw: { count: 4, canChallenge: true },
      hand: [redDrawTwo, wild],
      legalActions: [acceptDrawAction],
    });
    expect(stackBlockedHint(view, "p1", true)).toBe("+2 不能叠在 +4 上");
  });

  it("手里同时有 +4：不提示（+4 能接上，无需解释）", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      discardTop: plusFourTop,
      pendingDraw: { count: 4, canChallenge: true },
      hand: [redDrawTwo, wildDrawFour],
      legalActions: [
        { type: "stack", cardId: "red-draw_two-1" },
        acceptDrawAction,
      ],
    });
    expect(stackBlockedHint(view, "p1", true)).toBeUndefined();
  });

  it("手里没有 +2 也没有 +4（根本没有能接的牌）：不提示原因", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      discardTop: plusFourTop,
      pendingDraw: { count: 4, canChallenge: true },
      hand: [red5, wild],
      legalActions: [acceptDrawAction],
    });
    expect(stackBlockedHint(view, "p1", true)).toBeUndefined();
  });

  it("叠加房规关闭：不提示", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      discardTop: plusFourTop,
      pendingDraw: { count: 4, canChallenge: true },
      hand: [redDrawTwo],
      legalActions: [challengeAction, acceptDrawAction],
    });
    expect(stackBlockedHint(view, "p1", false)).toBeUndefined();
  });

  it("不轮到我：不提示", () => {
    const view = matchView({
      phase: "awaiting_draw_response",
      currentPlayerId: "p2",
      discardTop: plusFourTop,
      pendingDraw: { count: 4, canChallenge: false },
      hand: [redDrawTwo],
      legalActions: [],
    });
    expect(stackBlockedHint(view, "p1", true)).toBeUndefined();
  });

  it("其他阶段不提示（等待出牌、顶牌是 +4）", () => {
    const view = matchView({
      discardTop: plusFourTop,
      hand: [redDrawTwo],
      legalActions: [{ type: "draw" }],
    });
    expect(stackBlockedHint(view, "p1", true)).toBeUndefined();
  });
});

// 断线期间（连接状态不是「已连接」）的显示：快照可能已过期——服务器可能已把
// 回合交给托管 AI，界面不再催我出牌、手牌一律不高亮，提示让位给房间页顶部的
// 连接状态提示（issue：浏览器测试发现断线时仍显示「轮到你出牌」）。
describe("未连接时的手牌状态", () => {
  it("轮到我、等待出牌：没有牌是可出的，可出的也按变暗显示", () => {
    const view = matchView({
      hand: [red5, blue7, wild],
      legalActions: [{ type: "play", cardId: "red-5-1" }, { type: "draw" }],
    });
    const states = handCardStates(view, "p1", { connected: false });
    for (const card of view.hand) {
      expect(states.get(card.id)).not.toBe("playable");
    }
    expect(states.get("red-5-1")).toBe("dimmed");
    expect(states.get("blue-7-1")).toBe("dimmed");
  });

  it("可跳的响应窗口：没有牌是可出的，全部按变暗显示", () => {
    const view = windowView({
      hand: [red5Jump, blue7, wild],
      legalActions: [{ type: "play", cardId: "red-5-2" }, catchUnoAction],
    });
    const states = handCardStates(view, "p1", { connected: false });
    for (const card of view.hand) {
      expect(states.get(card.id)).not.toBe("playable");
    }
    expect(states.get("red-5-2")).toBe("dimmed");
  });

  it("等待出摸到的牌：刚摸到的那张也不高亮（全部正常显示）", () => {
    const view = matchView({
      phase: "awaiting_play_drawn",
      hand: [blue7, greenSkip],
      legalActions: [
        { type: "play_drawn", cardId: "green-skip-1" },
        { type: "keep_drawn" },
      ],
      drawnCard: greenSkip,
    });
    const states = handCardStates(view, "p1", { connected: false });
    expect(states.get("green-skip-1")).toBe("normal");
    expect(states.get("blue-7-1")).toBe("normal");
  });

  it("未连接时不显示响应窗口的等待提示（「可以跳牌！」也属于催促）", () => {
    const view = windowView({
      hand: [red5Jump, blue7],
      legalActions: [{ type: "play", cardId: "red-5-2" }, catchUnoAction],
    });
    expect(responseWindowHint(view, "p1", false)).toBeUndefined();
  });
});

describe("当前玩家座位块上的回合标记", () => {
  it("已连接、轮到我：显示「轮到你出牌」", () => {
    expect(
      turnBadge(matchView({ currentPlayerId: "p1" }), "p1", {
        meId: "p1",
        connected: true,
      }),
    ).toBe("轮到你出牌");
  });

  it("已连接、轮到别人：那个座位显示「出牌中」", () => {
    expect(
      turnBadge(matchView({ currentPlayerId: "p2" }), "p2", {
        meId: "p1",
        connected: true,
      }),
    ).toBe("出牌中");
  });

  it("已连接、座位不是当前玩家：不显示", () => {
    expect(
      turnBadge(matchView({ currentPlayerId: "p2" }), "p1", {
        meId: "p1",
        connected: true,
      }),
    ).toBeUndefined();
  });

  it("未连接、轮到我：不显示「轮到你出牌」，让位给连接状态提示", () => {
    expect(
      turnBadge(matchView({ currentPlayerId: "p1" }), "p1", {
        meId: "p1",
        connected: false,
      }),
    ).toBeUndefined();
  });

  it("未连接、轮到别人：也不显示「出牌中」（快照可能已过期）", () => {
    expect(
      turnBadge(matchView({ currentPlayerId: "p2" }), "p2", {
        meId: "p1",
        connected: false,
      }),
    ).toBeUndefined();
  });
});
