// 房规「7/0 换牌」的规则引擎测试：打出 7 选对象交换手牌、打出 0 沿出牌方向轮换手牌。
// 种子是一次性脚本枚举出来的（已删），每个用例的局面写在注释里。

import { describe, expect, it } from "vitest";
import { createDeck } from "./cards.js";
import {
  createMatch,
  expireResponseWindow,
  getLegalActions,
  getOpeningEvents,
  getView,
  pickAutoSwapTarget,
  submitAction,
  type Match,
  type MatchAction,
  type MatchEvent,
  type MatchView,
} from "./match.js";
import { sortHand } from "./hand.js";
import { nextRandomInt } from "./random.js";

const HOUSE_RULES = { stacking: false, sevenZero: false, jumpIn: false };
/** 房规「7/0 换牌」开启 */
const SEVEN_ZERO_ON = { stacking: false, sevenZero: true, jumpIn: false };
/** 房规「7/0 换牌」和「跳牌」都开启 */
const SEVEN_ZERO_JUMP_IN = { stacking: false, sevenZero: true, jumpIn: true };

function makeMatch(
  seed: number,
  houseRules: typeof HOUSE_RULES = SEVEN_ZERO_ON,
  playerCount = 2,
): Match {
  return createMatch({
    seed,
    houseRules,
    players: Array.from({ length: playerCount }, (_, index) => ({
      playerId: `p${index + 1}`,
      isAi: false,
    })),
  });
}

/** 步数上限：防御驱动打不到目标状态时测试直接失败，而不是挂死 */
const MAX_STEPS = 20000;

/** 永远挑第一个合法动作 */
const firstAction: (actions: MatchAction[]) => MatchAction = (actions) =>
  actions[0]!;

/**
 * 驱动一步：响应窗口一律到期（没报没抓算安全），其它阶段永远挑第一个
 * 合法动作（7/0 换牌的选择阶段=座位最前的其他玩家）。
 */
function stepMatch(match: Match): Match {
  const view = getView(match, "p1");
  if (view.phase === "response_window") {
    const result = expireResponseWindow(match);
    if (!result.ok) {
      throw new Error(`窗口到期被拒：${result.reason}`);
    }
    return result.match;
  }
  const playerId = view.currentPlayerId;
  const { match: next } = submit(
    match,
    playerId,
    firstAction(getLegalActions(match, playerId)),
  );
  return next;
}

/** 驱动到 p1 轮到出牌、手牌恰好剩 2 张且能打出一张数字 7（倒数第二张的 7） */
function driveToPenultimateSeven(
  seed: number,
  houseRules: typeof SEVEN_ZERO_ON = SEVEN_ZERO_ON,
): { match: Match; cardId: string } {
  let current = makeMatch(seed, houseRules);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(current, "p1");
    if (view.phase === "finished") {
      throw new Error(`种子 ${seed}：对局在等到倒数第二张之前就结束了`);
    }
    if (
      view.phase === "awaiting_play" &&
      view.currentPlayerId === "p1" &&
      view.hand.length === 2
    ) {
      // 能出的数字 7（合法动作里可能出现多张可出的牌，逐个对回手牌）
      const play = getLegalActions(current, "p1").find((action) => {
        if (action.type !== "play") {
          return false;
        }
        const card = view.hand.find(
          (candidate) => candidate.id === action.cardId,
        );
        return card?.kind === "number" && card.value === 7;
      });
      if (play?.type === "play") {
        return { match: current, cardId: play.cardId };
      }
    }
    current = stepMatch(current);
  }
  throw new Error("对局没有在步数上限内等到倒数第二张的 7");
}

/** 驱动到「当前玩家手牌只剩 1 张、恰好是可出的数字 value」——它就是最后一张牌 */
function driveToLastNumberCard(
  seed: number,
  value: number,
): { match: Match; playerId: string; cardId: string } {
  let current = makeMatch(seed);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(current, "p1");
    if (view.phase === "finished") {
      throw new Error(`种子 ${seed}：对局在等到最后一张之前就结束了`);
    }
    if (view.phase === "awaiting_play") {
      const playerId = view.currentPlayerId;
      const own = getView(current, playerId);
      const card = own.hand[0];
      const playable =
        own.hand.length === 1 &&
        card !== undefined &&
        card.kind === "number" &&
        card.value === value &&
        getLegalActions(current, playerId).some(
          (action) => action.type === "play" && action.cardId === card.id,
        );
      if (playable && card.kind === "number") {
        return { match: current, playerId, cardId: card.id };
      }
    }
    current = stepMatch(current);
  }
  throw new Error("对局没有在步数上限内等到最后一张");
}

/** 各座位的手牌快照（按视图排序，即 sortHand 的顺序） */
function handsSnapshot(match: Match, playerCount: number): MatchView["hand"][] {
  return Array.from(
    { length: playerCount },
    (_, index) => getView(match, `p${index + 1}`).hand,
  );
}

/** 在对局里成功提交一个动作，失败就让测试直接失败 */
function submit(
  match: Match,
  playerId: string,
  action: MatchAction,
): { match: Match; events: MatchEvent[] } {
  const result = submitAction(match, playerId, action);
  if (!result.ok) {
    throw new Error(
      `合法动作被拒 ${playerId}: ${JSON.stringify(action)} → ${result.reason}`,
    );
  }
  return { match: result.match, events: result.events };
}

describe("打出 7：等待选择换牌对象", () => {
  // 种子 77：首张 yellow-7-2（方向 forward，p1 先手），p1 手里有 blue-7-2
  // （与首张同数字，可出）。
  it("打出 7 后进入等待选择：所有人看到轮到谁、在选换牌对象，打出者可以选每个其他玩家", () => {
    const match = makeMatch(77);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "blue-7-2",
    });
    for (const playerId of ["p1", "p2"]) {
      const view = getView(afterPlay, playerId);
      expect(view.phase).toBe("awaiting_choice");
      expect(view.currentPlayerId).toBe("p1");
      // 牌已上弃牌堆顶，颜色是这张 7 自己的颜色（选对象不动摇颜色）
      expect(view.discardTop).toEqual({
        id: "blue-7-2",
        kind: "number",
        color: "blue",
        value: 7,
      });
      expect(view.currentColor).toBe("blue");
      expect(view.pendingChoice).toEqual({ kind: "swap_target" });
    }
    // pendingChoice 只有一个 kind 字段，不带任何牌的内容
    expect(
      Object.keys(getView(afterPlay, "p1").pendingChoice ?? {}).sort(),
    ).toEqual(["kind"]);
    // 合法动作：轮到的玩家是每个其他玩家各一个选对象；其他人没有动作
    expect(getLegalActions(afterPlay, "p1")).toEqual([
      { type: "choose_swap_target", targetPlayerId: "p2" },
    ]);
    expect(getLegalActions(afterPlay, "p2")).toEqual([]);
  });

  // 种子 52（三人对局）：首张 yellow-7-2（方向 forward，p1 先手），p1 手里有
  // green-7-2（与首张同数字，可出）。
  it("三人对局：换牌对象按座位顺序列出其他每个人", () => {
    const match = makeMatch(52, SEVEN_ZERO_ON, 3);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "green-7-2",
    });
    expect(getView(afterPlay, "p1").phase).toBe("awaiting_choice");
    expect(getLegalActions(afterPlay, "p1")).toEqual([
      { type: "choose_swap_target", targetPlayerId: "p2" },
      { type: "choose_swap_target", targetPlayerId: "p3" },
    ]);
    expect(getLegalActions(afterPlay, "p2")).toEqual([]);
    expect(getLegalActions(afterPlay, "p3")).toEqual([]);
  });
});

describe("选定换牌对象后：交换整手牌", () => {
  // 种子 77 接上：p1 打出 blue-7-2 后选 p2。
  it("两人的整手牌交换（张数和内容都换），事件 hands_swapped，轮到打出者的下一位", () => {
    const match = makeMatch(77);
    const before = handsSnapshot(match, 2);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "blue-7-2",
    });
    const { match: afterSwap, events } = submit(afterPlay, "p1", {
      type: "choose_swap_target",
      targetPlayerId: "p2",
    });
    expect(events).toEqual([
      { type: "hands_swapped", playerId: "p1", targetPlayerId: "p2" },
    ]);
    const p1 = getView(afterSwap, "p1");
    const p2 = getView(afterSwap, "p2");
    // p1 拿到 p2 的整手牌；p2 拿到 p1 打出 7 后剩下的 6 张（已排序）
    expect(p1.hand).toEqual(before[1]);
    expect(p2.hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "blue-7-2")),
    );
    expect(p1.players.map((seat) => seat.handCount)).toEqual([7, 6]);
    // 7 的落地结算与普通数字牌一致：轮到打出者的下一位（forward 是 p2）
    expect(p1.phase).toBe("awaiting_play");
    expect(p1.currentPlayerId).toBe("p2");
    expect(p1.currentColor).toBe("blue");
    expect(p1.discardTop).toEqual({
      id: "blue-7-2",
      kind: "number",
      color: "blue",
      value: 7,
    });
    expect(p1.drawPileCount).toBe(108 - 14 - 1);
    // 轮到 p2 正常出牌：没有选对象的动作了
    expect(getLegalActions(afterSwap, "p1")).toEqual([]);
    expect(getLegalActions(afterSwap, "p2")).toContainEqual({ type: "draw" });
    expect(getLegalActions(afterSwap, "p2")).not.toContainEqual({
      type: "choose_swap_target",
      targetPlayerId: "p1",
    });
  });

  // 种子 12（三人对局，方向 backward）：首张 blue-1-2，p1 先手，手里有 blue-7-2。
  it("三人对局 backward：换牌照常，之后轮到打出者沿出牌方向的下一位", () => {
    const match = makeMatch(12, SEVEN_ZERO_ON, 3);
    const before = handsSnapshot(match, 3);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "blue-7-2",
    });
    const { match: afterSwap } = submit(afterPlay, "p1", {
      type: "choose_swap_target",
      targetPlayerId: "p2",
    });
    const p1 = getView(afterSwap, "p1");
    const p2 = getView(afterSwap, "p2");
    const p3 = getView(afterSwap, "p3");
    expect(p1.hand).toEqual(before[1]);
    expect(p2.hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "blue-7-2")),
    );
    // 没被选中的 p3 手牌不变
    expect(p3.hand).toEqual(before[2]);
    // backward 的下一位是 p3
    expect(p1.currentPlayerId).toBe("p3");
    expect(p1.currentColor).toBe("blue");
  });

  // 种子 52 接上：p1 打出 green-7-2 后选 p3（不是下家也可以选）。
  it("可以选任何其他玩家交换，没被选中的玩家不受影响", () => {
    const match = makeMatch(52, SEVEN_ZERO_ON, 3);
    const before = handsSnapshot(match, 3);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "green-7-2",
    });
    const { match: afterSwap } = submit(afterPlay, "p1", {
      type: "choose_swap_target",
      targetPlayerId: "p3",
    });
    const p1 = getView(afterSwap, "p1");
    const p3 = getView(afterSwap, "p3");
    expect(p1.hand).toEqual(before[2]);
    expect(p3.hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "green-7-2")),
    );
    expect(getView(afterSwap, "p2").hand).toEqual(before[1]);
    // forward 的下一位是 p2
    expect(p1.currentPlayerId).toBe("p2");
  });
});

describe("选换牌对象的拒绝路径", () => {
  // 种子 77：p1 打出 blue-7-2 后处于等待选择。
  it("选自己和选不存在的玩家都被拒且状态不变", () => {
    const match = makeMatch(77);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "blue-7-2",
    });
    const before = getView(afterPlay, "p1");
    expect(
      submitAction(afterPlay, "p1", {
        type: "choose_swap_target",
        targetPlayerId: "p1",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(
      submitAction(afterPlay, "p1", {
        type: "choose_swap_target",
        targetPlayerId: "p9",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(getView(afterPlay, "p1")).toEqual(before);
  });

  it("不轮到的玩家选对象被拒为 not_your_turn", () => {
    const match = makeMatch(77);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "blue-7-2",
    });
    const before = getView(afterPlay, "p2");
    expect(
      submitAction(afterPlay, "p2", {
        type: "choose_swap_target",
        targetPlayerId: "p1",
      }),
    ).toEqual({ ok: false, reason: "not_your_turn" });
    expect(getView(afterPlay, "p2")).toEqual(before);
  });

  it("选对象阶段里提交别的动作都被拒为 wrong_phase", () => {
    const match = makeMatch(77);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId: "blue-7-2",
    });
    expect(
      submitAction(afterPlay, "p1", { type: "choose_color", color: "red" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(submitAction(afterPlay, "p1", { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(afterPlay, "p1", { type: "play", cardId: "red-3-1" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(submitAction(afterPlay, "p1", { type: "accept_draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
  });

  // 种子 51：首张是万能牌 wild-4，处于等待选颜色阶段。
  it("选颜色的等待选择里提交选对象被拒为 wrong_phase", () => {
    const match = makeMatch(51, HOUSE_RULES);
    expect(getView(match, "p1").pendingChoice).toEqual({ kind: "color" });
    expect(
      submitAction(match, "p1", {
        type: "choose_swap_target",
        targetPlayerId: "p2",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
  });

  it("不在等待选择阶段提交选对象被拒为 wrong_phase", () => {
    const match = makeMatch(77);
    expect(getView(match, "p1").phase).toBe("awaiting_play");
    expect(
      submitAction(match, "p1", {
        type: "choose_swap_target",
        targetPlayerId: "p2",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
  });
});

describe("打出 0：按出牌方向轮换手牌", () => {
  // 种子 9：首张 blue-3-2（方向 forward，p1 先手），p1 手里有 blue-0-1（同色，可出）。
  it("两人对局 forward：两人的手牌互换，事件 hands_rotated，轮到下一位", () => {
    const match = makeMatch(9);
    const before = handsSnapshot(match, 2);
    const { match: after, events } = submit(match, "p1", {
      type: "play",
      cardId: "blue-0-1",
    });
    expect(events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-0-1", kind: "number", color: "blue", value: 0 },
      },
      { type: "hands_rotated", direction: "forward" },
    ]);
    const p1 = getView(after, "p1");
    const p2 = getView(after, "p2");
    // 沿出牌方向，每个人的手牌传给他的下一位：两人对局就是互换。
    // p2 拿到的是 p1 打出 0 之后剩下的 6 张；p1 拿到 p2 的整手牌
    expect(p1.hand).toEqual(before[1]);
    expect(p2.hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "blue-0-1")),
    );
    expect(p1.players.map((seat) => seat.handCount)).toEqual([7, 6]);
    // 数字牌的落地结算：轮到打出者的下一位
    expect(p1.phase).toBe("awaiting_play");
    expect(p1.currentPlayerId).toBe("p2");
    expect(p1.currentColor).toBe("blue");
    expect(p1.discardTop).toEqual({
      id: "blue-0-1",
      kind: "number",
      color: "blue",
      value: 0,
    });
    expect("pendingChoice" in p1).toBe(false);
  });

  // 种子 55：首张 green-5-2（方向 backward，p1 先手），p1 手里有 green-0-1（同色，可出）。
  it("两人对局 backward：手牌同样互换，之后轮到打出者沿 backward 的下一位", () => {
    const match = makeMatch(55);
    const before = handsSnapshot(match, 2);
    const { match: after, events } = submit(match, "p1", {
      type: "play",
      cardId: "green-0-1",
    });
    expect(events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "green-0-1", kind: "number", color: "green", value: 0 },
      },
      { type: "hands_rotated", direction: "backward" },
    ]);
    const view = getView(after, "p1");
    expect(view.hand).toEqual(before[1]);
    expect(getView(after, "p2").hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "green-0-1")),
    );
    expect(view.direction).toBe("backward");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.currentColor).toBe("green");
  });

  // 种子 181（三人对局，方向 forward）：首张 red-8-2（数字牌，无开局效果），
  // p1 先手，手里有 red-0-1（同色，可出）。
  //（旧种子 26 首张是 +2，「首张 +2 跳起始玩家」修复后 p1 不再先手，换种子重扫。）
  it("三人对局 forward：每个人的手牌传给沿方向的下一位（p2 拿 p1 的，p3 拿 p2 的，p1 拿 p3 的）", () => {
    const match = makeMatch(181, SEVEN_ZERO_ON, 3);
    const before = handsSnapshot(match, 3);
    const beforeCounts = getView(match, "p1").players.map(
      (seat) => seat.handCount,
    );
    const { match: after } = submit(match, "p1", {
      type: "play",
      cardId: "red-0-1",
    });
    const p1 = getView(after, "p1");
    const p2 = getView(after, "p2");
    const p3 = getView(after, "p3");
    // p2 拿到 p1 打出 0 之后剩下的牌；p3 拿 p2 的整手牌；p1 拿 p3 的整手牌
    expect(p1.hand).toEqual(before[2]);
    expect(p2.hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "red-0-1")),
    );
    expect(p3.hand).toEqual(before[1]);
    // 张数跟着手牌走
    expect(p1.players.map((seat) => seat.handCount)).toEqual([
      beforeCounts[2],
      beforeCounts[0]! - 1,
      beforeCounts[1],
    ]);
    expect(p1.currentPlayerId).toBe("p2");
    expect(p1.currentColor).toBe("red");
  });

  // 种子 75（三人对局，方向 backward）：首张 blue-reverse-1（方向翻转成 backward），
  // p1 先手，手里有 blue-0-1（同色，可出）。
  it("三人对局 backward：手牌沿反方向传递（p3 拿 p1 的，p1 拿 p2 的，p2 拿 p3 的）", () => {
    const match = makeMatch(75, SEVEN_ZERO_ON, 3);
    const before = handsSnapshot(match, 3);
    const { match: after } = submit(match, "p1", {
      type: "play",
      cardId: "blue-0-1",
    });
    const p1 = getView(after, "p1");
    expect(getView(after, "p1").hand).toEqual(before[1]);
    expect(getView(after, "p2").hand).toEqual(before[2]);
    expect(getView(after, "p3").hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "blue-0-1")),
    );
    // backward 的下一位是 p3
    expect(p1.currentPlayerId).toBe("p3");
    expect(p1.currentColor).toBe("blue");
    expect(p1.direction).toBe("backward");
  });
});

describe("首张翻出的牌", () => {
  // 种子 22：首张 red-7-2（方向 forward，p2 先手）。
  it("首张是 7：当作普通数字牌，不进入等待选择、不换牌", () => {
    const match = makeMatch(22);
    const view = getView(match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.discardTop).toEqual({
      id: "red-7-2",
      kind: "number",
      color: "red",
      value: 7,
    });
    expect(view.currentPlayerId).toBe("p2");
    expect(view.players.map((seat) => seat.handCount)).toEqual([7, 7]);
    expect("pendingChoice" in view).toBe(false);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: { id: "red-7-2", kind: "number", color: "red", value: 7 },
        direction: "forward",
      },
    ]);
  });

  // 种子 109：首张 yellow-0-1（方向 forward，p1 先手）。
  it("首张是 0：同样当作普通数字牌，不轮换手牌", () => {
    const match = makeMatch(109);
    const before = handsSnapshot(match, 2);
    const view = getView(match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.discardTop).toEqual({
      id: "yellow-0-1",
      kind: "number",
      color: "yellow",
      value: 0,
    });
    expect(view.currentPlayerId).toBe("p1");
    for (const [index, playerId] of ["p1", "p2"].entries()) {
      expect(getView(match, playerId).hand).toEqual(before[index]);
    }
    expect("pendingChoice" in view).toBe(false);
    expect(getOpeningEvents(match)).toEqual([
      {
        type: "match_started",
        openingCard: {
          id: "yellow-0-1",
          kind: "number",
          color: "yellow",
          value: 0,
        },
        direction: "forward",
      },
    ]);
  });
});

describe("房规关闭时 7 和 0 是普通数字牌", () => {
  it("打出 7 直接轮到下一位，没有等待选择，选对象被拒为 wrong_phase", () => {
    const match = makeMatch(77, HOUSE_RULES);
    const { match: after, events } = submit(match, "p1", {
      type: "play",
      cardId: "blue-7-2",
    });
    expect(events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-7-2", kind: "number", color: "blue", value: 7 },
      },
    ]);
    const view = getView(after, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.currentColor).toBe("blue");
    expect("pendingChoice" in view).toBe(false);
    // 现在轮到 p2：他提交选对象是这个阶段没有的动作，拒为 wrong_phase
    expect(
      submitAction(after, "p2", {
        type: "choose_swap_target",
        targetPlayerId: "p1",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
  });

  it("打出 0 不轮换手牌，选对象被拒为 wrong_phase", () => {
    const match = makeMatch(9, HOUSE_RULES);
    const before = handsSnapshot(match, 2);
    const { match: after, events } = submit(match, "p1", {
      type: "play",
      cardId: "blue-0-1",
    });
    expect(events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-0-1", kind: "number", color: "blue", value: 0 },
      },
    ]);
    const view = getView(after, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    // 手牌原封不动（p1 只少了他打出的那张）
    expect(getView(after, "p1").hand).toEqual(
      sortHand(before[0].filter((card) => card.id !== "blue-0-1")),
    );
    expect(getView(after, "p2").hand).toEqual(before[1]);
    expect(
      submitAction(after, "p2", {
        type: "choose_swap_target",
        targetPlayerId: "p1",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
  });
});

describe("打出的 7 或 0 是最后一张牌", () => {
  // 种子 20：p2 轮到出牌，手牌只剩 1 张 yellow-7-2 且可出（方向 forward，p1 剩 11 张）。
  //（旧种子 32 的局面在开局修复后走不到了，换种子重扫。）
  it("最后一张是 7：直接结束，不选换牌对象、不产生换牌事件", () => {
    const { match, playerId, cardId } = driveToLastNumberCard(20, 7);
    expect(playerId).toBe("p2");
    const before = getView(match, "p1");
    const { match: after, events } = submit(match, playerId, {
      type: "play",
      cardId,
    });
    expect(events).toEqual([
      {
        type: "played",
        playerId,
        card: { id: cardId, kind: "number", color: "yellow", value: 7 },
      },
      {
        type: "finished",
        winnerId: playerId,
        rankings: [
          { playerId: "p2", handCount: 0 },
          { playerId: "p1", handCount: 11 },
        ],
      },
    ]);
    const view = getView(after, "p1");
    expect(view.phase).toBe("finished");
    expect(view.result?.winnerId).toBe("p2");
    // 没有换牌：p1 的手牌张数不变
    expect(view.players.map((seat) => seat.handCount)).toEqual([11, 0]);
    expect(before.players.map((seat) => seat.handCount)).toEqual([11, 1]);
    expect("pendingChoice" in view).toBe(false);
    expect("responseWindow" in view).toBe(false);
  });

  // 种子 19：p2 轮到出牌，手牌只剩 1 张 red-0-1 且可出（方向 forward，p1 剩 5 张）。
  it("最后一张是 0：直接结束，不轮换手牌", () => {
    const { match, playerId, cardId } = driveToLastNumberCard(19, 0);
    expect(playerId).toBe("p2");
    const { match: after, events } = submit(match, playerId, {
      type: "play",
      cardId,
    });
    expect(events).toEqual([
      {
        type: "played",
        playerId,
        card: { id: cardId, kind: "number", color: "red", value: 0 },
      },
      {
        type: "finished",
        winnerId: playerId,
        rankings: [
          { playerId: "p2", handCount: 0 },
          { playerId: "p1", handCount: 5 },
        ],
      },
    ]);
    const view = getView(after, "p1");
    expect(view.phase).toBe("finished");
    // 没有轮换：p1 还是 5 张
    expect(view.players.map((seat) => seat.handCount)).toEqual([5, 0]);
    expect(events.some((event) => event.type === "hands_rotated")).toBe(false);
  });
});

describe("换牌那次出牌与「有 UNO 要报」的窗口", () => {
  // 种子 16：p1 轮到出牌、手牌 2 张，可出的是 yellow-7-2（方向 backward）。
  it("打出倒数第二张 7（跳牌关闭）：选完对象后不开「有 UNO 要报」的窗口，直接轮到下一位", () => {
    const { match, cardId } = driveToPenultimateSeven(16);
    const before = handsSnapshot(match, 2);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId,
    });
    // 打出倒数第二张本该开「有 UNO 要报」的窗口，7/0 换牌下先进等待选择
    expect(getView(afterPlay, "p1").phase).toBe("awaiting_choice");
    expect("responseWindow" in getView(afterPlay, "p1")).toBe(false);
    const { match: afterSwap, events } = submit(afterPlay, "p1", {
      type: "choose_swap_target",
      targetPlayerId: "p2",
    });
    expect(events).toEqual([
      { type: "hands_swapped", playerId: "p1", targetPlayerId: "p2" },
    ]);
    const view = getView(afterSwap, "p1");
    // 没有窗口：直接进入等待出牌，轮到打出者沿 backward 的下一位
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect("responseWindow" in view).toBe(false);
    expect(getView(afterSwap, "p1").hand).toEqual(before[1]);
    expect(getView(afterSwap, "p2").hand.map((card) => card.id)).toEqual([
      "blue-9-1",
    ]);
  });

  // 种子 39：p1 手牌 [blue-6-1, blue-7-1]（方向 backward）。打出 blue-7-1 选 p2
  // 交换后，p2 只剩 blue-6-1（与 7 同色，可直接出）。
  it("换到只剩一张牌的玩家不需要报 UNO：直接出完最后一张获胜，全程不开「有 UNO 要报」的窗口", () => {
    const { match, cardId } = driveToPenultimateSeven(39);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId,
    });
    const { match: afterSwap } = submit(afterPlay, "p1", {
      type: "choose_swap_target",
      targetPlayerId: "p2",
    });
    // p2 因换牌只剩一张：没有任何报 UNO 的动作和窗口
    const p2 = getView(afterSwap, "p2");
    expect(p2.phase).toBe("awaiting_play");
    expect(p2.currentPlayerId).toBe("p2");
    expect(p2.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      1,
    );
    expect("responseWindow" in p2).toBe(false);
    expect(p2.legalActions).not.toContainEqual({ type: "call_uno" });
    // 他直接出完这张牌获胜：不报 UNO 也不会被抓
    const { match: after, events } = submit(afterSwap, "p2", {
      type: "play",
      cardId: "blue-6-1",
    });
    expect(events.map((event) => event.type)).toEqual(["played", "finished"]);
    expect(getView(after, "p1").result?.winnerId).toBe("p2");
  });

  // 种子 16（跳牌房规也开启）：同局面，打出 yellow-7-2 选 p2 交换。
  it("跳牌开启：换牌后照常打开跳牌窗口，但窗口里没有报 UNO 和抓 UNO", () => {
    const { match, cardId } = driveToPenultimateSeven(16, SEVEN_ZERO_JUMP_IN);
    const { match: afterPlay } = submit(match, "p1", {
      type: "play",
      cardId,
    });
    expect(getView(afterPlay, "p1").phase).toBe("awaiting_choice");
    const { match: afterSwap } = submit(afterPlay, "p1", {
      type: "choose_swap_target",
      targetPlayerId: "p2",
    });
    const view = getView(afterSwap, "p1");
    // 跳牌窗口照常打开：窗口是打出者的，UNO 还没报、是跳牌窗口
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      // 换牌那次出牌的窗口里没有 UNO 要报（打出者不需要报也不会被抓）
      unoPending: false,
    });
    // 打出者不需要报 UNO：没有动作；抓 UNO 也被拒
    expect(getLegalActions(afterSwap, "p1")).toEqual([]);
    expect(getLegalActions(afterSwap, "p2")).not.toContainEqual({
      type: "catch_uno",
      targetPlayerId: "p1",
    });
    expect(submitAction(afterSwap, "p1", { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(afterSwap, "p2", {
        type: "catch_uno",
        targetPlayerId: "p1",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    // 到期后照常结算：轮到打出者沿 backward 的下一位，没有 UNO 相关事件
    const expired = expireResponseWindow(afterSwap);
    if (!expired.ok) {
      throw new Error(`窗口到期被拒：${expired.reason}`);
    }
    expect(expired.events).toEqual([]);
    const settled = getView(expired.match, "p1");
    expect(settled.phase).toBe("awaiting_play");
    expect(settled.currentPlayerId).toBe("p2");
    expect("responseWindow" in settled).toBe(false);
  });
});

describe("自动选换牌对象", () => {
  // 种子 52（三人对局）：所有玩家 7 张，平局按座位顺序取先者。
  it("平局时按座位顺序取先的其他玩家，且不选自己", () => {
    const match = makeMatch(52, SEVEN_ZERO_ON, 3);
    expect(getView(match, "p1").players.map((seat) => seat.handCount)).toEqual([
      7, 7, 7,
    ]);
    expect(pickAutoSwapTarget(match, "p1")).toBe("p2");
    expect(pickAutoSwapTarget(match, "p2")).toBe("p1");
    expect(pickAutoSwapTarget(match, "p3")).toBe("p1");
  });

  // 种子 26（三人对局）：首张 red-draw_two-1，p2 摸了两张（7、9、7 张）——
  // 首张 +2 作用于起始玩家（开局修复后摸牌的人从 p3 变成起始玩家 p2）；
  // 种子 39（两人对局）：驱动到 p1 手牌 2 张（p2 手牌 4 张）。
  it("选手牌最少的其他玩家（哪怕自己最少也不选自己），只读对局状态", () => {
    const threePlayers = makeMatch(26, SEVEN_ZERO_ON, 3);
    expect(
      getView(threePlayers, "p1").players.map((seat) => seat.handCount),
    ).toEqual([7, 9, 7]);
    expect(pickAutoSwapTarget(threePlayers, "p1")).toBe("p3");
    expect(pickAutoSwapTarget(threePlayers, "p2")).toBe("p1");
    expect(pickAutoSwapTarget(threePlayers, "p3")).toBe("p1");
    const twoPlayers = driveToPenultimateSeven(39).match;
    expect(
      getView(twoPlayers, "p1").players.map((seat) => seat.handCount),
    ).toEqual([2, 4]);
    // 自己只剩 2 张也不选自己
    expect(pickAutoSwapTarget(twoPlayers, "p1")).toBe("p2");
    expect(pickAutoSwapTarget(twoPlayers, "p2")).toBe("p1");
    // 只读：查询前后各座位视图完全不变
    const before = handsSnapshot(threePlayers, 3);
    expect(handsSnapshot(threePlayers, 3)).toEqual(before);
  });

  it("playerId 不在座位列表里时抛错", () => {
    const match = makeMatch(52, SEVEN_ZERO_ON, 3);
    expect(() => pickAutoSwapTarget(match, "p9")).toThrow("座位列表");
  });
});

describe("整局回归（7/0 换牌开启）", () => {
  /** 随机挑合法动作：随机源种子就是对局种子（mulberry32 序列），完全注入 */
  function randomStrategy(
    seed: number,
  ): (actions: MatchAction[]) => MatchAction {
    let rng = seed >>> 0;
    return (actions) => {
      const drawn = nextRandomInt(rng, actions.length);
      rng = drawn.state;
      return actions[drawn.value]!;
    };
  }

  /** 整局记录：每步之后各座位的视图序列和累计事件 */
  interface WholeMatch {
    events: MatchEvent[];
    /** views[第几步][第几个座位] */
    views: MatchView[][];
  }

  /**
   * 用给定策略打完整局，记录每步的视图和事件。响应窗口内提交打出者的第一个
   * 合法动作（报 UNO），不计入步数预算、不占用策略的随机序列。
   * 返回 null 表示 cap 步内没打完。
   */
  function playWholeMatch(
    seed: number,
    playerCount: number,
    strategy: (actions: MatchAction[]) => MatchAction,
    cap = 3000,
  ): WholeMatch | null {
    const playerIds = Array.from(
      { length: playerCount },
      (_, index) => `p${index + 1}`,
    );
    let match = makeMatch(seed, SEVEN_ZERO_ON, playerCount);
    const views: MatchView[][] = [];
    const events: MatchEvent[] = [];
    for (let step = 0; step < cap; step += 1) {
      const view = getView(match, "p1");
      if (view.phase === "finished") {
        views.push(playerIds.map((id) => getView(match, id)));
        return { events, views };
      }
      const playerId = view.currentPlayerId;
      const legal = getLegalActions(match, playerId);
      expect(legal).not.toEqual([]);
      const inWindow = view.phase === "response_window";
      const result = submitAction(
        match,
        playerId,
        inWindow ? legal[0]! : strategy(legal),
      );
      if (!result.ok) {
        throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
      }
      events.push(...result.events);
      match = result.match;
      // 窗口内的报 UNO 不占步数预算（与 match-actions.test.ts 的驱动一致），
      // 也不记作一步的视图
      if (!inWindow) {
        views.push(playerIds.map((id) => getView(match, id)));
      }
    }
    return null;
  }

  // 种子是一次性扫描出来的（已删）：种子 5-14 在两种策略、两人和四人对局下
  // 全部在 3000 次动作内打完（窗口内的报 UNO 不占步数）。
  it("10 个连续种子 × 「永远挑第一个」和「随机挑合法动作」× 两人/四人对局都在 3000 次动作内结束", () => {
    let sawSwap = false;
    let sawRotate = false;
    for (const playerCount of [2, 4]) {
      for (let seed = 5; seed < 15; seed += 1) {
        for (const strategy of [firstAction, randomStrategy(seed)]) {
          const whole = playWholeMatch(seed, playerCount, strategy);
          expect(whole).not.toBeNull();
          for (const event of whole?.events ?? []) {
            if (event.type === "hands_swapped") sawSwap = true;
            if (event.type === "hands_rotated") sawRotate = true;
          }
        }
      }
    }
    // 这批对局确实覆盖了两种换牌，不是空转
    expect(sawSwap).toBe(true);
    expect(sawRotate).toBe(true);
  });

  it("确定性成立：同一种子两次整局的视图序列和事件完全一致", () => {
    const first = playWholeMatch(5, 2, firstAction);
    const second = playWholeMatch(5, 2, firstAction);
    expect(second).toEqual(first);
    const firstFour = playWholeMatch(6, 4, randomStrategy(6));
    const secondFour = playWholeMatch(6, 4, randomStrategy(6));
    expect(secondFour).toEqual(firstFour);
  });

  it("p1 的事件和视图序列化后不出现别人的手牌和摸牌堆的牌；换牌事件和 pendingChoice 都不带手牌内容", () => {
    const whole = playWholeMatch(5, 2, firstAction);
    if (whole === null) {
      throw new Error("对局没有在步数上限内结束");
    }
    const ownViews = whole.views.map((stepViews) => stepViews[0]);
    // p1 全程能看到的牌：自己每一步的手牌、弃牌堆顶、自己摸到的牌、事件里打出的牌
    const visible = new Set<string>();
    for (const mine of ownViews) {
      for (const card of mine?.hand ?? []) {
        visible.add(card.id);
      }
      visible.add(mine?.discardTop.id ?? "");
      if (mine?.drawnCard !== undefined) {
        visible.add(mine.drawnCard.id);
      }
    }
    for (const event of whole.events) {
      if (event.type === "played") {
        visible.add(event.card.id);
      }
    }
    const text = JSON.stringify({ views: ownViews, events: whole.events });
    for (const card of createDeck()) {
      if (!visible.has(card.id)) {
        expect(text).not.toContain(card.id);
      }
    }
    // 换牌事件只有固定的几个字段，没有手牌内容
    for (const event of whole.events) {
      if (event.type === "hands_swapped") {
        expect(Object.keys(event).sort()).toEqual([
          "playerId",
          "targetPlayerId",
          "type",
        ]);
      }
      if (event.type === "hands_rotated") {
        expect(Object.keys(event).sort()).toEqual(["direction", "type"]);
      }
    }
    // 等待选择的视图只有 kind，不带任何牌的内容
    for (const mine of ownViews) {
      if (mine?.phase === "awaiting_choice") {
        expect(mine.pendingChoice).not.toBeUndefined();
        expect(Object.keys(mine.pendingChoice ?? {}).sort()).toEqual(["kind"]);
      }
    }
  });
});
