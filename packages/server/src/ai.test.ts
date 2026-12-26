import { describe, expect, it } from "vitest";
import {
  createMatch,
  expireResponseWindow,
  getView,
  submitAction,
  type Card,
  type MatchView,
} from "@uno/shared";
import { chooseAiAction } from "./ai.js";
import { createFakeRandomSource } from "./testing.js";

// AI 贪心策略的单测：策略是纯函数，测试缝是它的公共接口。
// 视图手工构造（形状与 getView 的输出一致，legalActions 按引擎的固定顺序），
// 随机源用固定种子的假实现；预期值来自 issue #12 的规则和手算。

const RED_3: Card = { id: "red-3-1", kind: "number", color: "red", value: 3 };
const RED_5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const RED_7: Card = { id: "red-7-1", kind: "number", color: "red", value: 7 };
const YELLOW_5: Card = {
  id: "yellow-5-1",
  kind: "number",
  color: "yellow",
  value: 5,
};
const YELLOW_7: Card = {
  id: "yellow-7-1",
  kind: "number",
  color: "yellow",
  value: 7,
};
const GREEN_5: Card = {
  id: "green-5-1",
  kind: "number",
  color: "green",
  value: 5,
};
const BLUE_2: Card = {
  id: "blue-2-1",
  kind: "number",
  color: "blue",
  value: 2,
};
const BLUE_5: Card = {
  id: "blue-5-1",
  kind: "number",
  color: "blue",
  value: 5,
};
const BLUE_7: Card = {
  id: "blue-7-1",
  kind: "number",
  color: "blue",
  value: 7,
};
const BLUE_9: Card = {
  id: "blue-9-1",
  kind: "number",
  color: "blue",
  value: 9,
};
const BLUE_DRAW_TWO: Card = {
  id: "blue-draw_two-1",
  kind: "draw_two",
  color: "blue",
};
const WILD_1: Card = { id: "wild-1", kind: "wild" };
const WILD_2: Card = { id: "wild-2", kind: "wild" };
const WILD_FOUR_1: Card = { id: "wild_draw_four-1", kind: "wild_draw_four" };

/** 开一局真实对局时用的四个座位（首个是收视图的玩家） */
const FOUR_PLAYERS = [
  { playerId: "p1", isAi: true },
  { playerId: "p2", isAi: true },
  { playerId: "p3", isAi: true },
  { playerId: "p4", isAi: true },
];

/** 手工构造一个视图：默认「p1 等待出牌、当前颜色红、弃牌堆顶红 5」 */
function view(overrides: Partial<MatchView>): MatchView {
  return {
    phase: "awaiting_play",
    currentPlayerId: "p1",
    direction: "forward",
    currentColor: "red",
    discardTop: RED_5,
    drawPileCount: 40,
    hand: [],
    players: [
      { playerId: "p1", isAi: true, handCount: 0 },
      { playerId: "p2", isAi: true, handCount: 5 },
    ],
    legalActions: [],
    ...overrides,
  };
}

describe("AI 贪心策略：出牌", () => {
  it("出手里张数最多颜色的可出牌", () => {
    // 红 2 张（都可出）、黄 1 张（与顶牌同数字可出）：出红
    const result = chooseAiAction(
      view({
        hand: [RED_3, RED_7, YELLOW_5, BLUE_2],
        legalActions: [
          { type: "play", cardId: "red-3-1" },
          { type: "play", cardId: "red-7-1" },
          { type: "play", cardId: "yellow-5-1" },
          { type: "draw" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play", cardId: "red-3-1" });
  });

  it("颜色张数按整手手牌数计：不可出的牌也计入这种颜色的张数", () => {
    // 蓝 2 张（只有 blue-5 可出）、黄 1 张、红 1 张：蓝色张数最多，出 blue-5
    const result = chooseAiAction(
      view({
        hand: [RED_5, YELLOW_5, BLUE_5, BLUE_7],
        legalActions: [
          { type: "play", cardId: "red-5-1" },
          { type: "play", cardId: "yellow-5-1" },
          { type: "play", cardId: "blue-5-1" },
          { type: "draw" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play", cardId: "blue-5-1" });
  });

  it("颜色张数并列时按红黄绿蓝取先者", () => {
    // 黄、绿各 1 张且都可出：黄色在前
    const result = chooseAiAction(
      view({
        hand: [YELLOW_5, GREEN_5],
        legalActions: [
          { type: "play", cardId: "yellow-5-1" },
          { type: "play", cardId: "green-5-1" },
          { type: "draw" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play", cardId: "yellow-5-1" });
  });

  it("万能牌留到没有有色可出牌时才出", () => {
    // 手里有可出的红牌：宁可出红 3 也不出万能牌
    const result = chooseAiAction(
      view({
        hand: [WILD_1, RED_3],
        legalActions: [
          { type: "play", cardId: "red-3-1" },
          { type: "play", cardId: "wild-1" },
          { type: "draw" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play", cardId: "red-3-1" });
  });

  it("没有有色可出牌时出万能牌", () => {
    const result = chooseAiAction(
      view({
        hand: [WILD_1, BLUE_2],
        legalActions: [{ type: "play", cardId: "wild-1" }, { type: "draw" }],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play", cardId: "wild-1" });
  });

  it("手里没有当前颜色的牌时，+4 比万能牌先出", () => {
    const result = chooseAiAction(
      view({
        hand: [WILD_FOUR_1, WILD_2, BLUE_2],
        legalActions: [
          { type: "play", cardId: "wild_draw_four-1" },
          { type: "play", cardId: "wild-2" },
          { type: "draw" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play", cardId: "wild_draw_four-1" });
  });

  it("没有任何可出的牌就摸一张", () => {
    const result = chooseAiAction(
      view({
        hand: [YELLOW_7, BLUE_2],
        legalActions: [{ type: "draw" }],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "draw" });
  });
});

describe("AI 贪心策略：等待出摸到的牌", () => {
  it("摸到的 +4 在手里还有当前颜色牌时保留（经得起质疑）", () => {
    const drawn = WILD_FOUR_1;
    const result = chooseAiAction(
      view({
        phase: "awaiting_play_drawn",
        hand: [RED_3, drawn],
        drawnCard: drawn,
        legalActions: [
          { type: "play_drawn", cardId: "wild_draw_four-1" },
          { type: "keep_drawn" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "keep_drawn" });
  });

  it("摸到的 +4 在手里没有当前颜色牌时打出", () => {
    const drawn = WILD_FOUR_1;
    const result = chooseAiAction(
      view({
        phase: "awaiting_play_drawn",
        hand: [BLUE_2, drawn],
        drawnCard: drawn,
        legalActions: [
          { type: "play_drawn", cardId: "wild_draw_four-1" },
          { type: "keep_drawn" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play_drawn", cardId: "wild_draw_four-1" });
  });

  it("摸到有颜色的牌直接打出", () => {
    const drawn = YELLOW_5;
    const result = chooseAiAction(
      view({
        phase: "awaiting_play_drawn",
        hand: [drawn],
        drawnCard: drawn,
        legalActions: [
          { type: "play_drawn", cardId: "yellow-5-1" },
          { type: "keep_drawn" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play_drawn", cardId: "yellow-5-1" });
  });
});

describe("AI 贪心策略：等待选择", () => {
  const colorActions = [
    { type: "choose_color", color: "red" },
    { type: "choose_color", color: "yellow" },
    { type: "choose_color", color: "green" },
    { type: "choose_color", color: "blue" },
  ] as const;

  it("变色选手里最多的颜色", () => {
    // 蓝 3 张、红 1 张：蓝色最多
    const result = chooseAiAction(
      view({
        phase: "awaiting_choice",
        currentColor: null,
        discardTop: WILD_1,
        pendingChoice: { kind: "color" },
        hand: [BLUE_2, BLUE_5, BLUE_9, RED_3, WILD_FOUR_1],
        legalActions: [...colorActions],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "choose_color", color: "blue" });
  });

  it("颜色并列时按红黄绿蓝取先者", () => {
    const result = chooseAiAction(
      view({
        phase: "awaiting_choice",
        currentColor: null,
        discardTop: WILD_1,
        pendingChoice: { kind: "color" },
        hand: [RED_3, YELLOW_7, WILD_1],
        legalActions: [...colorActions],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "choose_color", color: "red" });
  });

  it("手里没有有色牌时选红", () => {
    const result = chooseAiAction(
      view({
        phase: "awaiting_choice",
        currentColor: null,
        discardTop: WILD_1,
        pendingChoice: { kind: "color" },
        hand: [WILD_1, WILD_FOUR_1],
        legalActions: [...colorActions],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "choose_color", color: "red" });
  });

  it("换牌选手牌最少的其他玩家，并列取座位靠前者", () => {
    // p2 和 p4 都是 2 张：按座位顺序取 p2
    const result = chooseAiAction(
      view({
        phase: "awaiting_choice",
        pendingChoice: { kind: "swap_target" },
        hand: [RED_3, RED_7, BLUE_2, BLUE_5],
        players: [
          { playerId: "p1", isAi: true, handCount: 4 },
          { playerId: "p2", isAi: false, handCount: 2 },
          { playerId: "p3", isAi: true, handCount: 6 },
          { playerId: "p4", isAi: false, handCount: 2 },
        ],
        legalActions: [
          { type: "choose_swap_target", targetPlayerId: "p2" },
          { type: "choose_swap_target", targetPlayerId: "p3" },
          { type: "choose_swap_target", targetPlayerId: "p4" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({
      type: "choose_swap_target",
      targetPlayerId: "p2",
    });
  });
});

describe("AI 贪心策略：等待摸牌回应", () => {
  /** 被一张可质疑的 +4 指到、手里没有能叠加的牌 */
  function challengeableView(): MatchView {
    return view({
      phase: "awaiting_draw_response",
      hand: [BLUE_2, YELLOW_7],
      pendingDraw: { count: 4, canChallenge: true },
      legalActions: [{ type: "challenge" }, { type: "accept_draw" }],
    });
  }

  it("同一视图、同一种子决定一致", () => {
    const first = chooseAiAction(
      challengeableView(),
      createFakeRandomSource(11),
    );
    const second = chooseAiAction(
      challengeableView(),
      createFakeRandomSource(11),
    );
    expect(first).toEqual(second);
  });

  it("可以质疑时按注入的随机源以 1/3 的概率质疑，固定种子可复现", () => {
    // 种子 7：假随机源第一次 nextInt(3) === 0（一次性枚举，见 notes/handoff.md）
    const CHALLENGE_SEED = 7;
    // 种子 1：假随机源第一次 nextInt(3) !== 0
    const NO_CHALLENGE_SEED = 1;
    expect(
      chooseAiAction(
        challengeableView(),
        createFakeRandomSource(CHALLENGE_SEED),
      ),
    ).toEqual({ type: "challenge" });
    expect(
      chooseAiAction(
        challengeableView(),
        createFakeRandomSource(NO_CHALLENGE_SEED),
      ),
    ).toEqual({ type: "accept_draw" });
  });

  it("大量样本里质疑的比例接近 1/3", () => {
    // 二项分布 B(3000, 1/3) 的标准差约 23.6，界宽取 ±6 个标准差
    let challenges = 0;
    for (let seed = 1; seed <= 3000; seed += 1) {
      if (
        chooseAiAction(challengeableView(), createFakeRandomSource(seed))
          ?.type === "challenge"
      ) {
        challenges += 1;
      }
    }
    expect(challenges).toBeGreaterThan(850);
    expect(challenges).toBeLessThan(1150);
  });

  it("不能质疑时绝不质疑：即使种子落在质疑区间", () => {
    // 被两张 +2 指到：canChallenge 是 false（只有被 +4 指到的本人能质疑）
    const result = chooseAiAction(
      view({
        phase: "awaiting_draw_response",
        hand: [BLUE_2, YELLOW_7],
        pendingDraw: { count: 2, canChallenge: false },
        legalActions: [{ type: "accept_draw" }],
      }),
      createFakeRandomSource(7),
    );
    expect(result).toEqual({ type: "accept_draw" });
  });

  it("能叠加就叠加", () => {
    const result = chooseAiAction(
      view({
        phase: "awaiting_draw_response",
        hand: [BLUE_DRAW_TWO, BLUE_2],
        pendingDraw: { count: 2, canChallenge: false },
        legalActions: [
          { type: "stack", cardId: "blue-draw_two-1" },
          { type: "accept_draw" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "stack", cardId: "blue-draw_two-1" });
  });

  it("能叠加就叠加：随机数落在质疑区间也叠加，且不消耗掷点", () => {
    // 规格：叠加优先于质疑。叠加可用的牌按 sortHand 序列出：+2 在 +4 之前，
    // 叠加取第一张
    const stackableView = view({
      phase: "awaiting_draw_response",
      hand: [BLUE_DRAW_TWO, WILD_FOUR_1],
      pendingDraw: { count: 4, canChallenge: true },
      legalActions: [
        { type: "challenge" },
        { type: "stack", cardId: "blue-draw_two-1" },
        { type: "stack", cardId: "wild_draw_four-1" },
        { type: "accept_draw" },
      ],
    });
    // 种子 7 的第一次 nextInt(3) === 0，落在质疑区间：仍叠加，不质疑
    expect(chooseAiAction(stackableView, createFakeRandomSource(7))).toEqual({
      type: "stack",
      cardId: "blue-draw_two-1",
    });
    // 叠加不消耗随机数：同一个随机源答完叠加后，再答「没有可叠牌」的视图，
    // 才第一次掷 1/3 的点——种子 7 掷出质疑。若叠加消耗了随机数，这里会是接受摸牌
    const shared = createFakeRandomSource(7);
    chooseAiAction(stackableView, shared);
    expect(chooseAiAction(challengeableView(), shared)).toEqual({
      type: "challenge",
    });
  });
});

describe("AI 贪心策略：响应窗口", () => {
  it("轮到自己报 UNO 就报", () => {
    const result = chooseAiAction(
      view({
        phase: "response_window",
        responseWindow: {
          playerId: "p1",
          unoCalled: false,
          unoPending: true,
          jumpIn: false,
        },
        legalActions: [{ type: "call_uno" }],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "call_uno" });
  });

  it("已经报过 UNO（或换牌窗口）没有动作，返回 null", () => {
    const result = chooseAiAction(
      view({
        phase: "response_window",
        responseWindow: {
          playerId: "p1",
          unoCalled: true,
          unoPending: true,
          jumpIn: false,
        },
        legalActions: [],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toBeNull();
  });

  it("别人开的窗口：能跳就跳", () => {
    const result = chooseAiAction(
      view({
        phase: "response_window",
        responseWindow: {
          playerId: "p2",
          unoCalled: false,
          unoPending: true,
          jumpIn: true,
        },
        legalActions: [
          { type: "play", cardId: "red-5-1" },
          { type: "catch_uno", targetPlayerId: "p2" },
        ],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "play", cardId: "red-5-1" });
  });

  it("别人开的窗口：不能跳时抓还没报 UNO 的打出者", () => {
    const result = chooseAiAction(
      view({
        phase: "response_window",
        responseWindow: {
          playerId: "p2",
          unoCalled: false,
          unoPending: true,
          jumpIn: false,
        },
        legalActions: [{ type: "catch_uno", targetPlayerId: "p2" }],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toEqual({ type: "catch_uno", targetPlayerId: "p2" });
  });

  it("别人开的窗口：打出者已报过 UNO 时不再抓（抓必失败）", () => {
    const result = chooseAiAction(
      view({
        phase: "response_window",
        responseWindow: {
          playerId: "p2",
          unoCalled: true,
          unoPending: true,
          jumpIn: true,
        },
        legalActions: [{ type: "catch_uno", targetPlayerId: "p2" }],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toBeNull();
  });
});

describe("AI 贪心策略：已结束与真实对局", () => {
  it("对局已结束时返回 null", () => {
    const result = chooseAiAction(
      view({
        phase: "finished",
        hand: [RED_3],
        legalActions: [],
      }),
      createFakeRandomSource(1),
    );
    expect(result).toBeNull();
  });

  it("真实对局里每个策略动作都合法，对局能一路提交到已结束", () => {
    // 种子取自既有协议测试用过的可打完种子（见 rooms.test.ts、handoff #14/#16）
    for (const seed of [19, 50, 103, 145]) {
      let match = createMatch({
        seed,
        houseRules: { stacking: false, sevenZero: false, jumpIn: false },
        players: FOUR_PLAYERS,
      });
      let guard = 0;
      while (getView(match, "p1").phase !== "finished" && guard < 400) {
        guard += 1;
        const viewerId = getView(match, "p1").currentPlayerId;
        const current = getView(match, viewerId);
        const action = chooseAiAction(current, createFakeRandomSource(seed));
        if (action === null) {
          // 响应窗口里没有动作：按引擎的到期规则关窗
          const expired = expireResponseWindow(match);
          if (!expired.ok) {
            throw new Error(`种子 ${seed}：策略返回 null 且窗口无法到期`);
          }
          match = expired.match;
          continue;
        }
        expect(current.legalActions).toContainEqual(action);
        const result = submitAction(match, viewerId, action);
        if (!result.ok) {
          throw new Error(`种子 ${seed}：策略动作被拒（${result.reason}）`);
        }
        match = result.match;
      }
      expect(getView(match, "p1").phase).toBe("finished");
    }
  });
});
