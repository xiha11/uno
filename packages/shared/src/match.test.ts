import { describe, expect, it } from "vitest";
import { createDeck } from "./cards.js";
import { sortHand } from "./hand.js";
import {
  createMatch,
  getLegalActions,
  getOpeningEvents,
  getView,
  submitAction,
  type Match,
  type MatchView,
} from "./match.js";

const HOUSE_RULES = { stacking: false, sevenZero: false, jumpIn: false };

function createTwoPlayerMatchWithSeed(seed: number) {
  return createMatch({
    seed,
    houseRules: HOUSE_RULES,
    players: [
      { playerId: "p1", isAi: false },
      { playerId: "p2", isAi: false },
    ],
  });
}

// 首张是数字牌 green-1-2 的种子：创建对局不产生首张效果，基础断言用它
function createTwoPlayerMatch() {
  return createTwoPlayerMatchWithSeed(13);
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
        "legalActions",
        "phase",
        "players",
        "recentDiscards",
      ].sort(),
    );
    expect(view.hand).toEqual(sortHand(view.hand));
  });
});

describe("确定性", () => {
  it("同一种子、同样的输入创建出的对局完全相等（所有座位的视图深比较）", () => {
    const options = {
      seed: 1,
      houseRules: HOUSE_RULES,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "ai1", isAi: true },
        { playerId: "p2", isAi: false },
      ] as const,
    };
    expect(viewsForAllSeats(createMatch(options))).toEqual(
      viewsForAllSeats(createMatch(options)),
    );
  });

  it("种子不同则对局不同", () => {
    const options = {
      houseRules: HOUSE_RULES,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
      ] as const,
    };
    const views = viewsForAllSeats(createMatch({ ...options, seed: 1 }));
    const other = viewsForAllSeats(createMatch({ ...options, seed: 2 }));
    expect(other).not.toEqual(views);
  });
});

describe("发牌人数", () => {
  // 2、3、8 名玩家各创建一次；座位里混入 AI 座位
  it.each([2, 3, 8])(
    "%i 名玩家时每人 7 张，手牌、摸牌堆、弃牌堆合计 108 张",
    (count) => {
      const players = Array.from({ length: count }, (_, index) => ({
        playerId: `p${index + 1}`,
        isAi: index % 2 === 1,
      }));
      const match = createMatch({ seed: 7, houseRules: HOUSE_RULES, players });
      const view = getView(match, "p1");
      expect(view.players.map((seat) => seat.handCount)).toEqual(
        Array<number>(count).fill(7),
      );
      // 弃牌堆恰有顶牌一张，摸牌堆是其余的牌
      expect(view.drawPileCount).toBe(108 - 7 * count - 1);
    },
  );

  it("玩家数量不在 2 到 8 之间时抛错", () => {
    const players = [{ playerId: "p1", isAi: false }];
    expect(() =>
      createMatch({ seed: 1, houseRules: HOUSE_RULES, players }),
    ).toThrow("玩家数量");
  });

  it("玩家 id 重复时抛错", () => {
    const players = [
      { playerId: "p1", isAi: false },
      { playerId: "p1", isAi: true },
    ];
    expect(() =>
      createMatch({ seed: 1, houseRules: HOUSE_RULES, players }),
    ).toThrow("玩家 id");
  });
});

describe("首张翻牌", () => {
  // 种子是一次性脚本枚举出来的（已删）：种子 9、11、42 第一次翻出的牌都是 +4
  // （11 重洗了两次才翻到普通牌）；首张 +4 仍然放回重洗重翻。
  it.each([9, 11, 42])(
    "种子 %i：首张 +4 放回重洗后翻到普通牌，牌数守恒，首张效果不影响牌数",
    (seed) => {
      const match = createTwoPlayerMatchWithSeed(seed);
      const view = getView(match, "p1");
      expect(["wild", "wild_draw_four"]).not.toContain(view.discardTop.kind);
      expect(view.drawPileCount).toBe(108 - 14 - 1);
      expect(view.currentColor).toBe(
        "color" in view.discardTop ? view.discardTop.color : undefined,
      );
    },
  );

  // 种子 51 第一次翻出的牌是万能牌 wild-4（起始玩家 p1，方向 forward）：
  // 首张万能牌不再重洗重翻，直接等待起始玩家选颜色。
  it("首张是万能牌：等待起始玩家选颜色，当前颜色未定，开局事件只有 match_started", () => {
    const match = createTwoPlayerMatchWithSeed(51);
    const view = getView(match, "p1");
    expect(view.discardTop).toEqual({ id: "wild-4", kind: "wild" });
    expect(view.phase).toBe("awaiting_choice");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.currentColor).toBe(null);
    // 牌数守恒：没有重洗，摸牌堆是发牌后剩下的全部
    expect(view.drawPileCount).toBe(108 - 14 - 1);
    expect(view.legalActions).toEqual([
      { type: "choose_color", color: "red" },
      { type: "choose_color", color: "yellow" },
      { type: "choose_color", color: "green" },
      { type: "choose_color", color: "blue" },
    ]);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: { id: "wild-4", kind: "wild" },
        direction: "forward",
      },
    ]);
  });

  it("首张万能牌选完颜色后，仍由起始玩家先出牌", () => {
    const match = createTwoPlayerMatchWithSeed(51);
    const chosen = submitAction(match, "p1", {
      type: "choose_color",
      color: "green",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    expect(chosen.events).toEqual([
      { type: "color_chosen", playerId: "p1", color: "green" },
    ]);
    const view = getView(chosen.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    // 首张不是起始玩家打出的，不跳过他：选完颜色仍轮到他出牌
    expect(view.currentPlayerId).toBe("p1");
    expect(view.currentColor).toBe("green");
    // 他现在可以出牌（手牌里有能出的牌），摸牌也总是合法
    expect(getLegalActions(chosen.match, "p1")).toContainEqual({
      type: "draw",
    });
    expect(getLegalActions(chosen.match, "p1").length).toBeGreaterThan(1);
  });

  it("种子 11：重洗后翻到反转，效果照常结算（两人对局起始玩家失去回合，方向反过来）", () => {
    // 首张 +4 重洗后翻到 yellow-reverse-1，起始玩家 p2，方向 backward；
    // 两人对局的反转等同跳过且作用于起始玩家：p2 失去回合，对方 p1 先出，方向反过来
    const match = createTwoPlayerMatchWithSeed(11);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: {
          id: "yellow-reverse-1",
          kind: "reverse",
          color: "yellow",
        },
        direction: "backward",
      },
      { type: "direction_reversed", direction: "forward" },
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(match, "p1");
    expect(view.discardTop).toEqual({
      id: "yellow-reverse-1",
      kind: "reverse",
      color: "yellow",
    });
    expect(view.currentColor).toBe("yellow");
    // 起始玩家 p2 被跳过，先出牌的是对方 p1
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("forward");
    expect(view.players.map((seat) => seat.handCount)).toEqual([7, 7]);
    expect(view.drawPileCount).toBe(108 - 14 - 1);
  });
});

describe("首张功能牌", () => {
  // 种子 20：首张 red-skip-2（方向 forward），起始玩家 p2。
  // 规格写的是首张效果作用于起始玩家：失去回合的是起始玩家 p2，
  // 先出牌的是他在出牌方向上的下一位 p1。
  it("首张是跳过：起始玩家失去回合，由他的下一位先出牌，开局事件顺序固定", () => {
    const match = createTwoPlayerMatchWithSeed(20);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: { id: "red-skip-2", kind: "skip", color: "red" },
        direction: "forward",
      },
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("forward");
  });

  // 种子 15：首张 red-reverse-1（方向 backward），起始玩家 p1。
  // 规格第 205 行：两人对局时反转等同于跳过，且首张效果作用于起始玩家——
  // 起始玩家 p1 失去回合，对方 p2 先出，方向反过来。
  it("首张是反转（两人对局）：起始玩家失去回合，对方先出，方向反过来", () => {
    const match = createTwoPlayerMatchWithSeed(15);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: { id: "red-reverse-1", kind: "reverse", color: "red" },
        direction: "backward",
      },
      { type: "direction_reversed", direction: "forward" },
      { type: "skipped", playerId: "p1" },
    ]);
    const view = getView(match, "p1");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.direction).toBe("forward");
  });

  // 种子 3（三人对局）：首张 green-reverse-2（方向 forward），起始玩家 p3。
  // 现状（钉住）：方向反过来，没有人失去回合，先出的是起始玩家沿
  // 新方向的下一位 p2（把起始玩家当发牌者，与官方规则一致）。
  it("首张是反转（三人对局）：调换出牌方向，先出的是起始玩家沿新方向的下一位", () => {
    const match = createMatch({
      seed: 3,
      houseRules: HOUSE_RULES,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
        { playerId: "p3", isAi: false },
      ],
    });
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: { id: "green-reverse-2", kind: "reverse", color: "green" },
        direction: "forward",
      },
      { type: "direction_reversed", direction: "backward" },
    ]);
    const view = getView(match, "p1");
    expect(view.direction).toBe("backward");
    expect(view.currentPlayerId).toBe("p2");
    // 没有人失去回合：三人的手牌都是发牌时的 7 张
    expect(view.players.map((seat) => seat.handCount)).toEqual([7, 7, 7]);
  });

  // 种子 1：首张 red-draw_two-1（方向 backward），起始玩家 p2。
  // 规格第 212 行：首张 +2 作用于起始玩家——p2 摸两张并失去回合，
  // 回合沿 backward 交给他的下一位 p1。
  it("首张是 +2：起始玩家摸两张并失去回合", () => {
    const match = createTwoPlayerMatchWithSeed(1);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: { id: "red-draw_two-1", kind: "draw_two", color: "red" },
        direction: "backward",
      },
      { type: "drew", playerId: "p2", count: 2 },
    ]);
    const view = getView(match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("backward");
    expect(view.players.map((seat) => seat.handCount)).toEqual([7, 9]);
    expect(view.drawPileCount).toBe(108 - 14 - 1 - 2);
  });

  // 种子 20（三人对局）：首张 blue-draw_two-1（方向 forward），起始玩家 p2。
  // 起始玩家摸两张并失去回合，回合沿 forward 交给他的下一位 p3。
  it("首张是 +2（三人对局）：起始玩家摸两张并失去回合，回合交给他的下一位", () => {
    const match = createMatch({
      seed: 20,
      houseRules: HOUSE_RULES,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
        { playerId: "p3", isAi: false },
      ],
    });
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: { id: "blue-draw_two-1", kind: "draw_two", color: "blue" },
        direction: "forward",
      },
      { type: "drew", playerId: "p2", count: 2 },
    ]);
    const view = getView(match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p3");
    expect(view.direction).toBe("forward");
    expect(view.players.map((seat) => seat.handCount)).toEqual([7, 9, 7]);
    expect(view.drawPileCount).toBe(108 - 21 - 1 - 2);
  });

  it("首张是数字牌：开局事件只有 match_started", () => {
    const match = createTwoPlayerMatchWithSeed(13);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: {
          id: "green-1-2",
          kind: "number",
          color: "green",
          value: 1,
        },
        direction: "backward",
      },
    ]);
    const view = getView(match, "p1");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("backward");
  });

  it("getOpeningEvents 返回副本：改动返回的事件不影响对局", () => {
    const match = createTwoPlayerMatchWithSeed(20);
    const before = getOpeningEvents(match);
    const mutated = getOpeningEvents(match);
    const started = mutated[0];
    if (started?.type !== "match_started") {
      throw new Error("第一个开局事件不是 match_started");
    }
    if (!("color" in started.openingCard)) {
      throw new Error("首张应该是带颜色的牌");
    }
    started.openingCard.color = "blue";
    mutated[1] = { type: "skipped", playerId: "p9" };
    expect(getOpeningEvents(match)).toEqual(before);
  });
});

describe("视图过滤", () => {
  it("playerId 不在座位列表里时抛错", () => {
    const match = createTwoPlayerMatch();
    expect(() => getView(match, "p3")).toThrow("座位列表");
  });

  it("视图序列化成文本后，不出现别人手牌和摸牌堆里任何一张牌", () => {
    const match = createTwoPlayerMatch();
    const view = getView(match, "p1");
    const text = JSON.stringify(view);
    // 整副牌里除自己的手牌和弃牌堆顶之外的所有 id（含对手手牌和摸牌堆的实际内容）
    // 都不该出现在文本里
    const visible = new Set([
      ...view.hand.map((card) => card.id),
      view.discardTop.id,
    ]);
    for (const card of createDeck()) {
      if (!visible.has(card.id)) {
        expect(text).not.toContain(card.id);
      }
    }
  });

  it("视图是副本：改动视图不影响后续取到的视图", () => {
    const match = createTwoPlayerMatch();
    const view = getView(match, "p1");
    const handSize = view.hand.length;
    view.hand.splice(0, 1);
    if ("color" in view.discardTop) {
      view.discardTop.color = "blue";
    }
    const fresh = getView(match, "p1");
    expect(fresh.hand).toHaveLength(handSize);
    expect(fresh.hand).toEqual(sortHand(fresh.hand));
    expect(fresh.discardTop).toEqual(getView(match, "p2").discardTop);
  });
});

describe("视图带弃牌堆最近牌", () => {
  // 种子 13：开局顶张 green-1-2（首张数字牌，无首张效果），p1 先手、方向
  // backward 但两人轮流打出，p1、p2 轮到的顺序不变。
  it("开局：最近牌只有弃牌堆顶张一张", () => {
    const match = createTwoPlayerMatch();
    const view = getView(match, "p1");
    expect(view.recentDiscards).toEqual([{ ...view.discardTop }]);
    expect(view.recentDiscards?.at(-1)).toEqual(view.discardTop);
  });

  // 种子 13：p1、p2 轮流打出的 5 张数字牌（种子是一次性脚本枚举出来的（已删））。
  const PLAYED_IN_ORDER = [
    "yellow-1-2",
    "yellow-5-2",
    "red-5-1",
    "red-0-1",
    "red-2-1",
  ];

  /** 依次打出 PLAYED_IN_ORDER 的前 count 张（p1、p2 轮流打出），返回终局句柄 */
  function playInOrder(match: Match, count: number): Match {
    let current = match;
    for (const [index, cardId] of PLAYED_IN_ORDER.slice(0, count).entries()) {
      const playerId = index % 2 === 0 ? "p1" : "p2";
      const result = submitAction(current, playerId, { type: "play", cardId });
      if (!result.ok) {
        throw new Error(`合法动作被拒：${result.reason}`);
      }
      current = result.match;
    }
    return current;
  }

  it("依次打出 4 张后：最近牌 5 张、按打出先后排、末尾是顶张", () => {
    const match = playInOrder(createTwoPlayerMatch(), 4);
    const view = getView(match, "p1");
    expect(view.recentDiscards).toEqual([
      { id: "green-1-2", kind: "number", color: "green", value: 1 },
      { id: "yellow-1-2", kind: "number", color: "yellow", value: 1 },
      { id: "yellow-5-2", kind: "number", color: "yellow", value: 5 },
      { id: "red-5-1", kind: "number", color: "red", value: 5 },
      { id: "red-0-1", kind: "number", color: "red", value: 0 },
    ]);
    expect(view.recentDiscards?.at(-1)).toEqual(view.discardTop);
  });

  it("打出第 5 张后：仍是 5 张，最早的 green-1-2 被挤掉", () => {
    const match = playInOrder(createTwoPlayerMatch(), 5);
    const view = getView(match, "p1");
    expect(view.recentDiscards).toHaveLength(5);
    expect(view.recentDiscards?.[0]?.id).toBe("yellow-1-2");
    expect(view.recentDiscards?.at(-1)?.id).toBe("red-2-1");
    expect(view.recentDiscards?.some((card) => card.id === "green-1-2")).toBe(
      false,
    );
    expect(view.recentDiscards?.at(-1)).toEqual(view.discardTop);
  });

  it("视图是副本：改动最近牌里的牌不影响后续取到的视图", () => {
    const match = playInOrder(createTwoPlayerMatch(), 5);
    const view = getView(match, "p1");
    const length = view.recentDiscards?.length ?? 0;
    const first = view.recentDiscards?.[0];
    if (first === undefined || !("color" in first)) {
      throw new Error("最近牌里没有带颜色的牌");
    }
    first.color = "blue";
    view.recentDiscards?.splice(0, 1);
    const fresh = getView(match, "p1");
    expect(fresh.recentDiscards).toHaveLength(length);
    expect(fresh.recentDiscards?.[0]?.id).toBe("yellow-1-2");
    expect(fresh.recentDiscards?.at(-1)?.id).toBe("red-2-1");
    expect(fresh.recentDiscards).toEqual(getView(match, "p2").recentDiscards);
  });

  // 种子 43（复制 match-actions.test.ts「质疑」节的构造）：开局顶张
  // yellow-9-1，p1 手里有出牌前当前颜色（yellow）的牌 yellow-0-1；p1 打出
  // wild_draw_four-4 并选蓝色后，p2 质疑成功——那张 +4 被弹回 p1 手里。
  it("质疑成功后：那张 +4 不在最近牌里，末尾等于恢复后的顶张", () => {
    const initial = getView(createTwoPlayerMatchWithSeed(43), "p1");
    expect(initial.currentColor).toBe("yellow");
    const played = submitAction(createTwoPlayerMatchWithSeed(43), "p1", {
      type: "play",
      cardId: "wild_draw_four-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "blue",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    // 打出 +4 还没被收回时，它在最近牌的末尾
    expect(getView(chosen.match, "p2").recentDiscards?.at(-1)?.id).toBe(
      "wild_draw_four-4",
    );
    const result = submitAction(chosen.match, "p2", { type: "challenge" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    const view = getView(result.match, "p2");
    expect(
      view.recentDiscards?.some((card) => card.id === "wild_draw_four-4"),
    ).toBe(false);
    // 弃牌堆回到只有开局顶张 yellow-9-1 一张
    expect(view.recentDiscards).toEqual([
      { id: "yellow-9-1", kind: "number", color: "yellow", value: 9 },
    ]);
    expect(view.recentDiscards?.at(-1)).toEqual(view.discardTop);
    expect(view.currentColor).toBe("yellow");
  });
});
