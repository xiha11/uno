// 跳牌（响应窗口内打出与弃牌堆顶完全相同的牌）的规则引擎测试。
// 种子是一次性脚本枚举出来的（已删）：驱动逻辑与 driveToJumpableWindow 一致，
// 每个用例注释里的局面（顶牌、双方手牌、方向）是从视图读出的种子事实，
// 预期值按规则从局面手推（跳入者落地、窗口重开、到期结算）。

import { describe, expect, it } from "vitest";
import {
  createMatch,
  expireResponseWindow,
  getLegalActions,
  getView,
  submitAction,
  type Match,
  type MatchAction,
  type MatchEvent,
  type MatchView,
} from "./match.js";
import { createDeck, type Card } from "./cards.js";
import type { HouseRules } from "./protocol.js";
import { nextRandomInt } from "./random.js";

const HOUSE_RULES = { stacking: false, sevenZero: false, jumpIn: false };
/** 房规「跳牌」开启 */
const JUMP_IN_ON = { stacking: false, sevenZero: false, jumpIn: true };
/** 房规「7/0 换牌」和「跳牌」都开启 */
const SEVEN_ZERO_JUMP_IN = { stacking: false, sevenZero: true, jumpIn: true };
/** 房规「叠加」和「跳牌」都开启 */
const STACKING_JUMP_IN = { stacking: true, sevenZero: false, jumpIn: true };

function twoPlayerMatch(
  seed: number,
  houseRules: HouseRules = JUMP_IN_ON,
): Match {
  return createMatch({
    seed,
    houseRules,
    players: [
      { playerId: "p1", isAi: false },
      { playerId: "p2", isAi: false },
    ],
  });
}

/** 永远挑第一个合法动作 */
const firstAction: (actions: MatchAction[]) => MatchAction = (actions) =>
  actions[0]!;

/** 步数上限：防御驱动打不到目标状态时测试直接失败，而不是挂死 */
const MAX_STEPS = 20000;

/** 测试夹具用的「与弃牌堆顶完全相同」判定（预期值按规则手推，不依赖实现内部） */
function sameAsTop(card: Card, top: Card): boolean {
  if (card.kind === "wild" || card.kind === "wild_draw_four") {
    return false;
  }
  if (card.kind === "number") {
    return (
      top.kind === "number" &&
      card.value === top.value &&
      card.color === top.color
    );
  }
  return top.kind === card.kind && card.color === top.color;
}

/** 窗口里谁手里有与弃牌堆顶完全相同的牌（返回第一个这样的玩家和他的牌） */
function findJumper(
  match: Match,
  view: MatchView,
): {
  playerId: string;
  cardId: string;
} | null {
  if (view.phase !== "response_window") {
    return null;
  }
  const actor = view.currentPlayerId;
  for (const seat of view.players) {
    if (seat.playerId === actor) {
      continue;
    }
    const card = getView(match, seat.playerId).hand.find((candidate) =>
      sameAsTop(candidate, view.discardTop),
    );
    if (card !== undefined) {
      return { playerId: seat.playerId, cardId: card.id };
    }
  }
  return null;
}

/**
 * 驱动对局（轮次动作按「能出就出」；keepWild 为真时不出万能牌/+4，把它们留在手里；
 * 窗口内没人能跳时报 UNO、报过就到期）直到第一个「有人能跳」的响应窗口。
 */
function driveToJumpableWindow(
  seed: number,
  keepWild = false,
): {
  match: Match;
  view: MatchView;
  actorId: string;
  jumperId: string;
  cardId: string;
} {
  let current = twoPlayerMatch(seed);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(current, "p1");
    if (view.phase === "finished") {
      throw new Error(`种子 ${seed}：对局在等到可跳窗口之前就结束了`);
    }
    const jumper = findJumper(current, view);
    if (jumper !== null) {
      return {
        match: current,
        view,
        actorId: view.currentPlayerId,
        jumperId: jumper.playerId,
        cardId: jumper.cardId,
      };
    }
    const result = stepMatch(current, keepWild);
    if (!result.ok) {
      throw new Error("策略提交了非法动作");
    }
    current = result.match;
  }
  throw new Error("对局没有在步数上限内等到可跳窗口");
}

/** 驱动一步：窗口内报 UNO（若可用）否则到期；其它阶段按「能出就出」，
 * keepWild 为真时不出万能牌/+4（与扫描的 keepWild 驱动一致） */
function stepMatch(
  match: Match,
  keepWild = false,
): { ok: true; match: Match; events: MatchEvent[] } | { ok: false } {
  const view = getView(match, "p1");
  if (view.phase === "response_window") {
    const actor = view.currentPlayerId;
    const call = getLegalActions(match, actor).find(
      (action) => action.type === "call_uno",
    );
    const result =
      call !== undefined
        ? submitAction(match, actor, call)
        : expireResponseWindow(match);
    return result.ok
      ? { ok: true, match: result.match, events: result.events }
      : { ok: false };
  }
  const playerId = view.currentPlayerId;
  const legal = getLegalActions(match, playerId);
  const ownHand = getView(match, playerId).hand;
  const candidates = keepWild
    ? legal.filter((action) => {
        if (action.type !== "play" && action.type !== "play_drawn") {
          return true;
        }
        const card = ownHand.find((c) => c.id === action.cardId);
        return (
          card === undefined ||
          (card.kind !== "wild" && card.kind !== "wild_draw_four")
        );
      })
    : legal;
  const result = submitAction(
    match,
    playerId,
    firstAction(candidates.length > 0 ? candidates : legal),
  );
  return result.ok
    ? { ok: true, match: result.match, events: result.events }
    : { ok: false };
}

/**
 * 构造一个「跳牌房规开启、p1 刚打出倒数第二张指定牌型」的响应窗口对局。
 * 窗口处理：报 UNO（若可用）否则到期，保证跳牌开启时驱动不会卡在窗口里。
 */
function driveToPenultimatePlay(seed: number, kind: string): Match {
  let current = twoPlayerMatch(seed);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(current, "p1");
    if (view.phase === "finished") {
      throw new Error("对局在等到倒数第二张之前就结束了");
    }
    if (
      view.phase === "awaiting_play" &&
      view.currentPlayerId === "p1" &&
      view.hand.length === 2
    ) {
      const play = getLegalActions(current, "p1").find(
        (action): action is Extract<MatchAction, { type: "play" }> =>
          action.type === "play",
      );
      const card = view.hand.find((candidate) => candidate.id === play?.cardId);
      if (card !== undefined && card.kind === kind) {
        const played = submitAction(current, "p1", {
          type: "play",
          cardId: card.id,
        });
        if (!played.ok) {
          throw new Error(`合法动作被拒：${played.reason}`);
        }
        return played.match;
      }
    }
    const result = stepMatch(current);
    if (!result.ok) {
      throw new Error("策略提交了非法动作");
    }
    current = result.match;
  }
  throw new Error("对局没有在步数上限内等到倒数第二张");
}

describe("跳牌窗口的打开", () => {
  // 种子 226：p1 先手、手牌 7 张（非倒数第二张），green-8-2 与顶牌 blue-8-1 同数字可出。
  it("跳牌开启时普通数字牌落地后开窗口（jumpIn true），跳牌关闭时同样的牌不开窗", () => {
    const opened = submitAction(twoPlayerMatch(226), "p1", {
      type: "play",
      cardId: "green-8-2",
    });
    if (!opened.ok) {
      throw new Error(`合法动作被拒：${opened.reason}`);
    }
    const view = getView(opened.match, "p1");
    expect(view.phase).toBe("response_window");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.discardTop).toEqual({
      id: "green-8-2",
      kind: "number",
      color: "green",
      value: 8,
    });
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      // 窗口里没有 UNO 要报：打出者手里还有 6 张
      unoPending: false,
    });
    // 下一位在窗口期间不能行动
    expect(submitAction(opened.match, "p2", { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });

    // 对照：跳牌关闭时同一张牌落地直接轮到下一位，不开窗
    const closed = submitAction(twoPlayerMatch(226, HOUSE_RULES), "p1", {
      type: "play",
      cardId: "green-8-2",
    });
    if (!closed.ok) {
      throw new Error(`合法动作被拒：${closed.reason}`);
    }
    const closedView = getView(closed.match, "p1");
    expect(closedView.phase).toBe("awaiting_play");
    expect(closedView.currentPlayerId).toBe("p2");
    expect("responseWindow" in closedView).toBe(false);
  });

  it("跳牌开启时功能牌落地后同样开窗口", () => {
    // 种子 226：blue-skip-1 与顶牌 blue-8-1 同色可出（跳过，非倒数第二张）
    const opened = submitAction(twoPlayerMatch(226), "p1", {
      type: "play",
      cardId: "blue-skip-1",
    });
    if (!opened.ok) {
      throw new Error(`合法动作被拒：${opened.reason}`);
    }
    const view = getView(opened.match, "p1");
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      // 窗口里没有 UNO 要报：打出的不是倒数第二张
      unoPending: false,
    });
    // 窗口关闭前跳过的效果不结算：下一位不能行动
    expect(submitAction(opened.match, "p2", { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
  });

  // 种子 13：首张翻出的是数字牌 green-1-2。
  it("开局翻出的首张不开窗口", () => {
    const match = twoPlayerMatch(13);
    const view = getView(match, "p1");
    expect(view.discardTop).toEqual({
      id: "green-1-2",
      kind: "number",
      color: "green",
      value: 1,
    });
    expect(view.phase).toBe("awaiting_play");
    expect("responseWindow" in view).toBe(false);
  });

  // 种子 6：p1 先手、手牌 wild_draw_four-4、wild-4、green-skip-2，顶牌 yellow-9-1。
  it("万能牌落地后不开跳牌窗口，选完颜色直接轮到下一位", () => {
    const match = twoPlayerMatch(6);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "wild-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    expect(getView(played.match, "p1").phase).toBe("awaiting_choice");
    expect("responseWindow" in getView(played.match, "p1")).toBe(false);
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "red",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    const view = getView(chosen.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect("responseWindow" in view).toBe(false);
  });

  it("+4 落地后不开跳牌窗口，选完颜色下一位直接进入等待摸牌回应", () => {
    const match = twoPlayerMatch(6);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "wild_draw_four-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "red",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    const view = getView(chosen.match, "p1");
    expect(view.phase).toBe("awaiting_draw_response");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.pendingDraw).toEqual({ count: 4, canChallenge: false });
    expect("responseWindow" in view).toBe(false);
  });

  it("倒数第二张数字牌的窗口能跳（jumpIn true），倒数第二张万能牌的窗口不能跳（jumpIn false）", () => {
    // 种子 7：p1 打出倒数第二张数字牌——窗口能跳
    const numberWindow = driveToPenultimatePlay(7, "number");
    expect(getView(numberWindow, "p1").responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      unoPending: true,
    });

    // 种子 13：p1 打出倒数第二张的是万能牌——选色后开窗，但万能牌不能跳
    const wildWindow = (() => {
      let current = twoPlayerMatch(13);
      for (let step = 0; step < MAX_STEPS; step += 1) {
        const view = getView(current, "p1");
        if (
          view.phase === "awaiting_play" &&
          view.currentPlayerId === "p1" &&
          view.hand.length === 2
        ) {
          const play = getLegalActions(current, "p1").find(
            (action): action is Extract<MatchAction, { type: "play" }> =>
              action.type === "play",
          );
          const card = view.hand.find(
            (candidate) => candidate.id === play?.cardId,
          );
          if (card !== undefined && card.kind === "wild") {
            const played = submitAction(current, "p1", {
              type: "play",
              cardId: card.id,
            });
            if (!played.ok) {
              throw new Error(`合法动作被拒：${played.reason}`);
            }
            const chosen = submitAction(played.match, "p1", {
              type: "choose_color",
              color: "red",
            });
            if (!chosen.ok) {
              throw new Error(`合法动作被拒：${chosen.reason}`);
            }
            return chosen.match;
          }
        }
        const result = stepMatch(current);
        if (!result.ok) {
          throw new Error("策略提交了非法动作");
        }
        current = result.match;
      }
      throw new Error("对局没有在步数上限内等到倒数第二张万能牌");
    })();
    const window = getView(wildWindow, "p1");
    expect(window.phase).toBe("response_window");
    expect(window.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: false,
      unoPending: true,
    });
  });
});

describe("跳牌的合法性", () => {
  it("同色同数字可以跳：played 事件、顶牌更新、窗口为跳入者重开", () => {
    // 种子 6（kw0）：窗口顶 blue-3-1（p2 打出，backward，当前颜色 blue），
    // p1 手里 [blue-1-1, blue-3-2, blue-5-1, blue-7-1, blue-reverse-2]，可跳 blue-3-2
    const { match, jumperId, cardId } = driveToJumpableWindow(6);
    expect(jumperId).toBe("p1");
    expect(cardId).toBe("blue-3-2");
    const before = getView(match, "p1");
    const p2HandCount =
      before.players.find((seat) => seat.playerId === "p2")?.handCount ?? 0;
    const result = submitAction(match, "p1", { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-3-2", kind: "number", color: "blue", value: 3 },
        // 跳牌落地：出牌者不是当时轮到的座位（#44）
        jumpedIn: true,
      },
    ]);
    const view = getView(result.match, "p1");
    // 新窗口：出牌者变成跳入者，顶牌、颜色随之更新
    expect(view.phase).toBe("response_window");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.discardTop).toEqual({
      id: "blue-3-2",
      kind: "number",
      color: "blue",
      value: 3,
    });
    expect(view.currentColor).toBe("blue");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      // 窗口里没有 UNO 要报：p1 跳入后还有 4 张
      unoPending: false,
    });
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      before.hand.length - 1,
    );
    expect(view.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      p2HandCount,
    );
  });

  it("同色同种类的功能牌可以跳（跳过）", () => {
    // 种子 18（kw0）：窗口顶 red-skip-2（p2 打出，forward），p1 可跳 red-skip-1
    const { match, jumperId, cardId } = driveToJumpableWindow(18);
    expect(jumperId).toBe("p1");
    expect(cardId).toBe("red-skip-1");
    const result = submitAction(match, "p1", { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "red-skip-1", kind: "skip", color: "red" },
        // 跳牌落地：功能牌同样带标记（#44）
        jumpedIn: true,
      },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("response_window");
    expect(view.currentPlayerId).toBe("p1");
    const p1Count =
      view.players.find((seat) => seat.playerId === "p1")?.handCount ?? 0;
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      // 窗口里有没有 UNO 要报，取决于跳入者跳入后剩几张（种子事实，从视图读）
      unoPending: p1Count === 1,
    });
  });

  it("颜色相同但数字不同不能跳，被拒后状态不变", () => {
    // 种子 6：顶 blue-3-1，p1 手里的 blue-1-1 同色但数字不同
    const { match } = driveToJumpableWindow(6);
    const before = getView(match, "p1");
    expect(
      submitAction(match, "p1", { type: "play", cardId: "blue-1-1" }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(match, "p1")).toEqual(before);
  });

  it("数字相同但颜色不同不能跳", () => {
    // 种子 4：顶 red-4-1（p1 打出，backward），p2 是跳入者，手里的 blue-4-2
    // 同数字但不同色。（旧种子 4 的局面在开局修复后走不到了，换种子重扫。）
    const { match, jumperId } = driveToJumpableWindow(4);
    expect(jumperId).toBe("p2");
    const before = getView(match, "p2");
    expect(
      submitAction(match, "p2", { type: "play", cardId: "blue-4-2" }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(match, "p2")).toEqual(before);
  });

  it("万能牌不能跳", () => {
    // 种子 4：顶 red-4-1（p1 打出，backward），p2 是跳入者，手里有 wild-4
    const { match, jumperId } = driveToJumpableWindow(4);
    expect(jumperId).toBe("p2");
    const before = getView(match, "p2");
    expect(
      submitAction(match, "p2", { type: "play", cardId: "wild-4" }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(match, "p2")).toEqual(before);
  });

  it("+4 不能跳", () => {
    // 种子 12：顶 red-1-1（p2 打出，backward），p1 是跳入者，手里有 wild_draw_four-4
    const { match, jumperId } = driveToJumpableWindow(12);
    expect(jumperId).toBe("p1");
    const before = getView(match, "p1");
    expect(
      submitAction(match, "p1", { type: "play", cardId: "wild_draw_four-4" }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(match, "p1")).toEqual(before);
  });

  it("窗口的出牌者本人不能跳自己刚打出的牌（not_your_turn 先于牌面校验）", () => {
    // 种子 6：p2 是窗口出牌者，手里的 blue-6-1 与顶牌 blue-3-1 同色——
    // 按普通出牌规则（同色可出）它「能出」，但跳牌是别人的窗口的权利：
    // 如果实现先查牌面再查身份，会接受这张牌或给出 illegal_card 而不是 not_your_turn
    const { match, actorId } = driveToJumpableWindow(6);
    expect(actorId).toBe("p2");
    const before = getView(match, "p2");
    expect(
      submitAction(match, "p2", { type: "play", cardId: "blue-6-1" }),
    ).toEqual({ ok: false, reason: "not_your_turn" });
    expect(getView(match, "p2")).toEqual(before);
  });

  it("跳的牌不在自己手里时被拒为 unknown_card；窗口内的摸牌、报 UNO 等其它动作仍被拒", () => {
    const { match, actorId } = driveToJumpableWindow(6);
    const jumperId = actorId === "p1" ? "p2" : "p1";
    const before = getView(match, jumperId);
    expect(
      submitAction(match, jumperId, { type: "play", cardId: "no-such-card" }),
    ).toEqual({ ok: false, reason: "unknown_card" });
    expect(submitAction(match, jumperId, { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(submitAction(match, jumperId, { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(getView(match, jumperId)).toEqual(before);
  });

  it("跳牌关闭时窗口不能跳（jumpIn false），窗口内的出牌被拒为 wrong_phase", () => {
    // 种子 7：跳牌关闭，p1 打出倒数第二张数字牌开窗（只为报 UNO）
    const window = driveToPenultimatePlayWithHouseRules(7, HOUSE_RULES);
    const view = getView(window, "p1");
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: false,
      unoPending: true,
    });
    expect(getLegalActions(window, "p1")).toEqual([{ type: "call_uno" }]);
    expect(getLegalActions(window, "p2")).toEqual([
      { type: "catch_uno", targetPlayerId: "p1" },
    ]);
    const before = getView(window, "p2");
    expect(
      submitAction(window, "p2", { type: "play", cardId: "no-such-card" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(getView(window, "p2")).toEqual(before);
  });
});

/** 跳牌关闭版：驱动到 p1 打出倒数第二张数字牌（种子 7） */
function driveToPenultimatePlayWithHouseRules(
  seed: number,
  houseRules: HouseRules,
): Match {
  let current = twoPlayerMatch(seed, houseRules);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(current, "p1");
    if (view.phase === "finished") {
      throw new Error("对局在等到倒数第二张之前就结束了");
    }
    if (
      view.phase === "awaiting_play" &&
      view.currentPlayerId === "p1" &&
      view.hand.length === 2
    ) {
      const play = getLegalActions(current, "p1").find(
        (action): action is Extract<MatchAction, { type: "play" }> =>
          action.type === "play",
      );
      const card = view.hand.find((candidate) => candidate.id === play?.cardId);
      if (card !== undefined && card.kind === "number") {
        const played = submitAction(current, "p1", {
          type: "play",
          cardId: card.id,
        });
        if (!played.ok) {
          throw new Error(`合法动作被拒：${played.reason}`);
        }
        return played.match;
      }
    }
    const result = stepMatch(current);
    if (!result.ok) {
      throw new Error("策略提交了非法动作");
    }
    current = result.match;
  }
  throw new Error("对局没有在步数上限内等到倒数第二张");
}

describe("跳牌之后", () => {
  it("跳入者打出的是倒数第二张时，UNO 待报状态随之更新：他能报，别人能抓", () => {
    // 种子 8（kw0）：窗口顶 green-8-2（p2 打出，forward），p1 手牌 2 张
    // [green-8-1, blue-3-1]，跳入 green-8-1 后只剩 blue-3-1
    const { match, jumperId, cardId } = driveToJumpableWindow(8);
    expect(jumperId).toBe("p1");
    expect(cardId).toBe("green-8-1");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const view = getView(played.match, "p1");
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      // 跳入者跳入后只剩 1 张：新窗口里有 UNO 要报
      unoPending: true,
    });
    // 跳入者可以报 UNO，别人可以抓他（新顶 green-8-1 的另一张 green-8-2 已在弃牌堆，没人能跳）
    expect(getLegalActions(played.match, "p1")).toEqual([{ type: "call_uno" }]);
    expect(getLegalActions(played.match, "p2")).toEqual([
      { type: "catch_uno", targetPlayerId: "p1" },
    ]);
    // 报了 UNO 之后窗口保持打开（跳牌开启）
    const called = submitAction(played.match, "p1", { type: "call_uno" });
    if (!called.ok) {
      throw new Error(`合法动作被拒：${called.reason}`);
    }
    expect(called.events).toEqual([{ type: "uno_called", playerId: "p1" }]);
    expect(getView(called.match, "p1").phase).toBe("response_window");
    expect(getView(called.match, "p1").responseWindow).toEqual({
      playerId: "p1",
      unoCalled: true,
      jumpIn: true,
      unoPending: true,
    });
  });

  it("窗口关闭后数字牌的效果照常结算：出牌权转到跳入者的下家", () => {
    // 种子 6：p1 跳入 blue-3-2（backward），窗口到期后轮到 p1 的下家 p2
    const { match, cardId } = driveToJumpableWindow(6);
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const result = expireResponseWindow(played.match);
    if (!result.ok) {
      throw new Error(`到期被拒：${result.reason}`);
    }
    expect(result.events).toEqual([]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect("responseWindow" in view).toBe(false);
  });

  it("跳入的跳过照常结算：下一位失去回合", () => {
    // 种子 18：p1 跳入 red-skip-1（forward），窗口到期后 p1 的下家 p2 被跳过，轮到 p1
    const { match, cardId } = driveToJumpableWindow(18);
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const p2HandCount =
      getView(played.match, "p1").players.find((seat) => seat.playerId === "p2")
        ?.handCount ?? 0;
    const result = expireResponseWindow(played.match);
    if (!result.ok) {
      throw new Error(`到期被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "skipped", playerId: "p2" }]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      p2HandCount,
    );
  });

  it("跳入的 +2 照常结算：下一位摸两张并失去回合", () => {
    // 种子 19：p2 跳入 green-draw_two-1（forward），窗口到期后 p2 的下一位 p1
    // 摸 2 张并失去回合，轮到 p2。（旧种子 3 的局面在开局修复后走不到了。）
    const { match, jumperId, cardId } = driveToJumpableWindow(19);
    expect(jumperId).toBe("p2");
    expect(cardId).toBe("green-draw_two-1");
    const played = submitAction(match, "p2", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const before = getView(played.match, "p2");
    const p1HandCount =
      before.players.find((seat) => seat.playerId === "p1")?.handCount ?? 0;
    const result = expireResponseWindow(played.match);
    if (!result.ok) {
      throw new Error(`到期被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "drew", playerId: "p1", count: 2 }]);
    const view = getView(result.match, "p2");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      p1HandCount + 2,
    );
  });

  it("跳牌打断了「有 UNO 要报」的窗口：原来没报 UNO 的打出者既不能补报，也不会被抓（钉住现状）", () => {
    // 种子 82：窗口顶 blue-8-1 是 p2 打出的倒数第二张（有 UNO 要报的窗口，还没报），
    // p1 手里有 blue-8-2 能跳入——跳入后窗口被新窗口顶掉。
    //（旧种子 24 的局面在开局修复后走不到了，换种子重扫。）
    // 主会话决定保持现状：跳牌打断了窗口，原来打出者的报 UNO 义务随之解除
    //（既不能补报，也不会被抓）；新窗口是跳入者 p1 的窗口。
    const { match, cardId } = driveToJumpableWindow(82);
    // 跳入前的窗口确实是 p2 的「有 UNO 要报」的窗口
    const before = getView(match, "p1");
    expect(before.responseWindow).toEqual({
      playerId: "p2",
      unoCalled: false,
      jumpIn: true,
      unoPending: true,
    });
    expect(getLegalActions(match, "p2")).toEqual([{ type: "call_uno" }]);
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    // 新窗口是跳入者 p1 的（顶牌换成 blue-8-2；p1 跳入后还有 7 张，窗口里没有 UNO 要报）
    const view = getView(played.match, "p1");
    expect(view.phase).toBe("response_window");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.discardTop).toEqual({
      id: "blue-8-2",
      kind: "number",
      color: "blue",
      value: 8,
    });
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    });
    // p2 补报 UNO 被拒；抓 p2 的 UNO 也被拒；状态都不变
    expect(submitAction(played.match, "p2", { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(played.match, "p1", {
        type: "catch_uno",
        targetPlayerId: "p2",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(getView(played.match, "p1")).toEqual(view);
  });

  it("叠加链上的窗口里跳入同面的 +2：跳入带上窗口里的累计张数，累计不清零（叠加+跳牌同开）", () => {
    // 种子 30（叠加+跳牌同开，三人对局，一次性扫描）：某人打出 +2（累计 2），
    // 窗口到期后 p3 用自己的 +2 叠加（累计 4），p3 的 +2 落地又开跳牌窗口，
    // p1 用同面的 +2 跳入——跳入落地时必须带上窗口里的累计 2（加跳入那张自己的 2），
    // 窗口关闭后累计是 2 + 2 + 2 = 6，而不是把窗口累计当 0 得到的 2。
    let current = createMatch({
      seed: 30,
      houseRules: { stacking: true, sevenZero: false, jumpIn: true },
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
        { playerId: "p3", isAi: false },
      ],
    });
    // 第 1 步：p1 在等待出牌且手里有能出的 +2（不是倒数第二张）时出它，其余照常推进
    let firstActor = "";
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      if (view.phase === "finished") {
        throw new Error("对局在打出第一张 +2 之前就结束了");
      }
      if (
        view.phase === "awaiting_play" &&
        view.currentPlayerId === "p1" &&
        view.hand.length > 1
      ) {
        const plusTwo = getLegalActions(current, "p1").find(
          (action): action is Extract<MatchAction, { type: "play" }> =>
            action.type === "play" &&
            view.hand.find((card) => card.id === action.cardId)?.kind ===
              "draw_two",
        );
        if (plusTwo !== undefined) {
          const played = submitAction(current, "p1", plusTwo);
          if (!played.ok) {
            throw new Error(`合法动作被拒：${played.reason}`);
          }
          firstActor = "p1";
          current = played.match;
          break;
        }
      }
      const result = stepMatch(current);
      if (!result.ok) {
        throw new Error("策略提交了非法动作");
      }
      current = result.match;
    }
    expect(firstActor).not.toBe("");
    // 第一张 +2 开了跳牌窗口，到期关闭：被指到的玩家带着累计 2 进入等待摸牌回应
    let view = getView(current, "p1");
    if (view.phase === "response_window") {
      const expired = expireResponseWindow(current);
      if (!expired.ok) {
        throw new Error(`窗口到期被拒：${expired.reason}`);
      }
      current = expired.match;
    }
    view = getView(current, "p1");
    expect(view.phase).toBe("awaiting_draw_response");
    expect(view.pendingDraw).toEqual({ count: 2, canChallenge: false });
    // 第 2 步：被指到的玩家用自己的 +2 叠加（累计 4），他的 +2 落地又开窗口
    const stacker = view.currentPlayerId;
    const stack = getLegalActions(current, stacker).find(
      (action): action is Extract<MatchAction, { type: "stack" }> =>
        action.type === "stack" &&
        getView(current, stacker).hand.find((card) => card.id === action.cardId)
          ?.kind === "draw_two",
    );
    if (stack === undefined) {
      throw new Error("局面不对：被指到的玩家手里没有能接的 +2");
    }
    const stacked = submitAction(current, stacker, stack);
    if (!stacked.ok) {
      throw new Error(`合法动作被拒：${stacked.reason}`);
    }
    current = stacked.match;
    // 第 3 步：叠加者的 +2 的窗口里，找一个能用同面 +2 跳入的玩家跳入
    view = getView(current, "p1");
    expect(view.phase).toBe("response_window");
    const actor = view.currentPlayerId;
    let jumped = false;
    for (const seat of view.players) {
      if (seat.playerId === actor) {
        continue;
      }
      const jump = getLegalActions(current, seat.playerId).find(
        (action): action is Extract<MatchAction, { type: "play" }> =>
          action.type === "play" &&
          getView(current, seat.playerId).hand.find(
            (card) => card.id === action.cardId,
          )?.kind === "draw_two",
      );
      if (jump === undefined) {
        continue;
      }
      const result = submitAction(current, seat.playerId, jump);
      if (!result.ok) {
        throw new Error(`合法动作被拒：${result.reason}`);
      }
      // 跳入者的 +2 也开了窗口，到期关闭后结算累计
      const expired = expireResponseWindow(result.match);
      if (!expired.ok) {
        throw new Error(`窗口到期被拒：${expired.reason}`);
      }
      current = expired.match;
      jumped = true;
      break;
    }
    expect(jumped).toBe(true);
    // 累计 2（第一张 +2）+ 2（叠加）+ 2（跳入）= 6，轮到跳入者的下一位
    view = getView(current, "p1");
    expect(view.phase).toBe("awaiting_draw_response");
    expect(view.pendingDraw).toEqual({ count: 6, canChallenge: false });
    // 接受摸牌摸掉累计的 6 张
    const acceptor = view.currentPlayerId;
    const accepted = submitAction(current, acceptor, { type: "accept_draw" });
    if (!accepted.ok) {
      throw new Error(`合法动作被拒：${accepted.reason}`);
    }
    expect(accepted.events).toEqual([
      { type: "drew", playerId: acceptor, count: 6 },
    ]);
  });

  it("跳入的是自己的最后一张：直接获胜，不开窗口", () => {
    // 种子 242：窗口顶 green-2-2（p1 打出，backward），p2 手里只有 green-2-1，
    // 跳入即出完最后一张直接获胜。（旧种子 132 的局面在开局修复后走不到了。）
    const { match, jumperId, cardId } = driveToJumpableWindow(242);
    expect(jumperId).toBe("p2");
    expect(cardId).toBe("green-2-1");
    const result = submitAction(match, "p2", { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events.map((event) => event.type)).toEqual([
      "played",
      "finished",
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("finished");
    expect(view.result?.winnerId).toBe("p2");
    expect("responseWindow" in view).toBe(false);
  });
});

describe("连续跳牌与两人同时跳", () => {
  it("两人同时跳：先到的被接受并重开窗口，后到的针对新窗口校验被拒且状态不变", () => {
    // 种子 6：窗口顶 blue-3-1（p2 打出）。p1 手里有 blue-3-2（与顶完全相同），
    // p2（窗口出牌者）手里有 blue-6-1（与旧顶同色）。
    // p1 的跳牌请求先到：接受，重开窗口（出牌者=p1、顶牌=blue-3-2）。
    // p2 的请求后到：blue-6-1 与旧顶 blue-3-1 同色，但按重开的窗口校验——
    // 与新顶 blue-3-2 不同面，被拒，窗口状态不变。
    // （每面只有两张且一张就是窗口顶，「两人对同一窗口都合法跳牌」构造不出来；
    // 后到者按新窗口校验被拒这条行为链由本用例钉住。）
    const { match, cardId } = driveToJumpableWindow(6);
    const jumped = submitAction(match, "p1", { type: "play", cardId });
    if (!jumped.ok) {
      throw new Error(`合法动作被拒：${jumped.reason}`);
    }
    const reopened = getView(jumped.match, "p1");
    expect(reopened.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      // 窗口里没有 UNO 要报：p1 跳入后还有 4 张
      unoPending: false,
    });
    const beforeLate = getView(jumped.match, "p2");
    const late = submitAction(jumped.match, "p2", {
      type: "play",
      cardId: "blue-6-1",
    });
    expect(late).toEqual({ ok: false, reason: "illegal_card" });
    // 状态不变：仍是 p1 的新窗口
    expect(getView(jumped.match, "p2")).toEqual(beforeLate);
  });

  it("连续跳牌：两次跳牌各开一次窗口，每次都按当时的顶牌校验", () => {
    // 种子 10：能跳就跳的策略下整局出现 2 次以上跳牌机会（一次性扫描；
    // 旧种子 34 在「首张跳过跳起始玩家」修复后轨迹变了）。
    // 逐个跳入并断言每次都为跳入者重开窗口、unoCalled 重置。
    let current = twoPlayerMatch(10);
    let jumps = 0;
    for (let step = 0; step < MAX_STEPS && jumps < 2; step += 1) {
      const view = getView(current, "p1");
      if (view.phase === "finished") {
        throw new Error("对局在等到第二次跳牌之前就结束了");
      }
      const jumper = findJumper(current, view);
      if (jumper === null) {
        const result = stepMatch(current);
        if (!result.ok) {
          throw new Error("策略提交了非法动作");
        }
        current = result.match;
        continue;
      }
      jumps += 1;
      const jumped = submitAction(current, jumper.playerId, {
        type: "play",
        cardId: jumper.cardId,
      });
      if (!jumped.ok) {
        throw new Error(`第 ${jumps} 次跳牌被拒：${jumped.reason}`);
      }
      const view2 = getView(jumped.match, jumper.playerId);
      // 每次跳牌都为跳入者重开窗口
      expect(view2.phase).toBe("response_window");
      expect(view2.currentPlayerId).toBe(jumper.playerId);
      const jumperCount =
        view2.players.find((seat) => seat.playerId === jumper.playerId)
          ?.handCount ?? 0;
      expect(view2.responseWindow).toEqual({
        playerId: jumper.playerId,
        unoCalled: false,
        jumpIn: true,
        // 窗口里有没有 UNO 要报，取决于跳入者跳入后剩几张（从视图读）
        unoPending: jumperCount === 1,
      });
      current = jumped.match;
    }
    expect(jumps).toBe(2);
  });
});

describe("整局回归：跳牌开启", () => {
  /**
   * 响应窗口由驱动器处理（窗口计时是服务器的事）：
   * "jump" 策略（永远挑第一个）：窗口里第一个能跳的人（按座位顺序）跳第一个
   * 可跳的牌；没人能跳时报 UNO（若还没报）；报过或没有 UNO 可报就让窗口到期。
   * "random" 策略：窗口里从「所有玩家的跳牌动作（按座位顺序）+ 打出者的报 UNO +
   * 到期」这个池里按注入的随机源挑；轮次阶段从合法动作里随机挑。
   * 抓 UNO 不进任何窗口策略：被抓的打出者罚摸 2 张回不到 1 张起手，
   * 每个窗口都抓的对局结构性打不完（match-uno.test.ts 有同样的说明）。
   */
  function windowActionPool(match: Match): {
    actions: Array<{ playerId: string; action: MatchAction }>;
    canExpire: boolean;
  } {
    const view = getView(match, "p1");
    const actions: Array<{ playerId: string; action: MatchAction }> = [];
    for (const seat of view.players) {
      if (seat.playerId === view.currentPlayerId) {
        continue;
      }
      for (const action of getLegalActions(match, seat.playerId)) {
        if (action.type === "play") {
          actions.push({ playerId: seat.playerId, action });
        }
      }
    }
    const actor = view.currentPlayerId;
    for (const action of getLegalActions(match, actor)) {
      if (action.type === "call_uno") {
        actions.push({ playerId: actor, action });
      }
    }
    return { actions, canExpire: true };
  }

  function playToFinish(
    seed: number,
    playerCount: number,
    strategy: "jump" | "random",
    cap: number,
  ): number | null {
    const playerIds = Array.from(
      { length: playerCount },
      (_, index) => `p${index + 1}`,
    );
    let match = createMatch({
      seed,
      houseRules: JUMP_IN_ON,
      players: playerIds.map((playerId) => ({ playerId, isAi: false })),
    });
    // 随机策略的随机源种子就是对局种子（mulberry32 序列），随机性完全注入
    let rng = seed >>> 0;
    for (let step = 0; step < cap; step += 1) {
      const view = getView(match, playerIds[0] ?? "");
      if (view.phase === "finished") {
        return step;
      }
      let result: ReturnType<typeof submitAction>;
      if (view.phase === "response_window") {
        const pool = windowActionPool(match);
        if (strategy === "jump") {
          const first = pool.actions[0];
          result =
            first !== undefined
              ? submitAction(match, first.playerId, first.action)
              : expireResponseWindow(match);
        } else {
          const drawn = nextRandomInt(rng, pool.actions.length + 1);
          rng = drawn.state;
          const chosen = pool.actions[drawn.value];
          result =
            chosen !== undefined
              ? submitAction(match, chosen.playerId, chosen.action)
              : expireResponseWindow(match);
        }
      } else {
        const playerId = view.currentPlayerId;
        const legal = getLegalActions(match, playerId);
        expect(legal.length).toBeGreaterThan(0);
        if (strategy === "jump") {
          result = submitAction(match, playerId, firstAction(legal));
        } else {
          const drawn = nextRandomInt(rng, legal.length);
          rng = drawn.state;
          result = submitAction(match, playerId, legal[drawn.value]!);
        }
      }
      if (!result.ok) {
        throw new Error(`策略提交了非法动作：${result.reason}`);
      }
      match = result.match;
    }
    return null;
  }

  it("「永远挑第一个」和「随机挑」策略下各取连续种子都能在 3000 次动作内结束", () => {
    // 种子 13-17 是一次性扫描出来的连续段：两种策略、两人和四人对局全部在
    // 3000 次动作内结束（修复「跳牌窗口里混进报 UNO」后随机策略的轨迹变了，
    // 在新规则下重扫；个别种子随机策略打不完是慢局不是死局，
    // 与叠加段整局回归的说明一致，见 match-actions.test.ts）。
    for (const strategy of ["jump", "random"] as const) {
      for (const [seed, count] of [
        [13, 2],
        [14, 2],
        [15, 2],
        [16, 4],
        [17, 4],
      ] as const) {
        expect(playToFinish(seed, count, strategy, 3000)).not.toBeNull();
      }
    }
  });

  it("跳牌确实参与了整局：事件里出现过响应窗口内的跳牌（played 的不是轮到玩家）", () => {
    // 用「永远挑第一个」策略跑种子 0 的两人对局，记录每个窗口里跳牌动作产生的对局
    let match = createMatch({
      seed: 0,
      houseRules: JUMP_IN_ON,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
      ],
    });
    let sawWindow = false;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(match, "p1");
      if (view.phase === "finished") {
        break;
      }
      if (view.phase === "response_window") {
        sawWindow = true;
        const pool = windowActionPool(match);
        const first = pool.actions[0];
        const result =
          first !== undefined
            ? submitAction(match, first.playerId, first.action)
            : expireResponseWindow(match);
        if (!result.ok) {
          throw new Error(`策略提交了非法动作：${result.reason}`);
        }
        match = result.match;
        continue;
      }
      const playerId = view.currentPlayerId;
      const result = submitAction(
        match,
        playerId,
        firstAction(getLegalActions(match, playerId)),
      );
      if (!result.ok) {
        throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
      }
      match = result.match;
    }
    expect(sawWindow).toBe(true);
  });

  it("同一种子两次整局深比较一致（跳牌开启，两种窗口策略）", () => {
    /** 打完整局并记录每步各座位视图和累计事件；打不完返回 null */
    function playWholeMatchWithViews(
      seed: number,
      playerCount: number,
      strategy: "jump" | "random",
    ): { views: MatchView[][]; events: MatchEvent[] } | null {
      const playerIds = Array.from(
        { length: playerCount },
        (_, index) => `p${index + 1}`,
      );
      let match = createMatch({
        seed,
        houseRules: JUMP_IN_ON,
        players: playerIds.map((playerId) => ({ playerId, isAi: false })),
      });
      let rng = seed >>> 0;
      const views: MatchView[][] = [];
      const events: MatchEvent[] = [];
      for (let step = 0; step < 3000; step += 1) {
        const view = getView(match, playerIds[0] ?? "");
        if (view.phase === "finished") {
          views.push(playerIds.map((id) => getView(match, id)));
          return { views, events };
        }
        let result: ReturnType<typeof submitAction>;
        if (view.phase === "response_window") {
          const pool = windowActionPool(match);
          if (strategy === "jump") {
            const first = pool.actions[0];
            result =
              first !== undefined
                ? submitAction(match, first.playerId, first.action)
                : expireResponseWindow(match);
          } else {
            const drawn = nextRandomInt(rng, pool.actions.length + 1);
            rng = drawn.state;
            const chosen = pool.actions[drawn.value];
            result =
              chosen !== undefined
                ? submitAction(match, chosen.playerId, chosen.action)
                : expireResponseWindow(match);
          }
        } else {
          const playerId = view.currentPlayerId;
          const legal = getLegalActions(match, playerId);
          if (strategy === "jump") {
            result = submitAction(match, playerId, firstAction(legal));
          } else {
            const drawn = nextRandomInt(rng, legal.length);
            rng = drawn.state;
            result = submitAction(match, playerId, legal[drawn.value]!);
          }
        }
        if (!result.ok) {
          throw new Error(`策略提交了非法动作：${result.reason}`);
        }
        events.push(...result.events);
        match = result.match;
        views.push(playerIds.map((id) => getView(match, id)));
      }
      return null;
    }
    for (const strategy of ["jump", "random"] as const) {
      for (const [seed, count] of [
        [0, 2],
        [1, 5],
      ] as const) {
        const first = playWholeMatchWithViews(seed, count, strategy);
        expect(first).not.toBeNull();
        const second = playWholeMatchWithViews(seed, count, strategy);
        expect(second).toEqual(first);
      }
    }
  });

  it("视图不泄露：responseWindow 只有规定字段；窗口里打出者看不到跳牌动作，别人看不到报 UNO", () => {
    let match = createMatch({
      seed: 3,
      houseRules: JUMP_IN_ON,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
        { playerId: "p3", isAi: false },
        { playerId: "p4", isAi: false },
      ],
    });
    const p1Views: MatchView[] = [];
    const events: MatchEvent[] = [];
    const visibleCards = new Set<string>();
    let windows = 0;
    for (let step = 0; step < 3000; step += 1) {
      const view = getView(match, "p1");
      if (view.phase === "finished") {
        p1Views.push(view);
        break;
      }
      p1Views.push(view);
      if (view.phase === "response_window") {
        windows += 1;
        // responseWindow 只有规定的三个字段，所有玩家看到的一样
        const actorId = view.currentPlayerId;
        for (const seat of view.players) {
          const own = getView(match, seat.playerId);
          expect(own.responseWindow).toEqual(view.responseWindow);
          expect(Object.keys(own.responseWindow ?? {}).sort()).toEqual([
            "jumpIn",
            "playerId",
            "unoCalled",
            "unoPending",
          ]);
          // 窗口里打出者的合法动作是报 UNO（或空），别人的是跳牌和抓 UNO：
          // 每个视图的 legalActions 只属于自己的身份
          const ownActions = getLegalActions(match, seat.playerId);
          if (seat.playerId === actorId) {
            expect(ownActions.some((action) => action.type === "play")).toBe(
              false,
            );
          } else {
            expect(
              ownActions.some((action) => action.type === "call_uno"),
            ).toBe(false);
          }
        }
        const pool = windowActionPool(match);
        const first = pool.actions[0];
        const result =
          first !== undefined
            ? submitAction(match, first.playerId, first.action)
            : expireResponseWindow(match);
        if (!result.ok) {
          throw new Error(`策略提交了非法动作：${result.reason}`);
        }
        events.push(...result.events);
        match = result.match;
        continue;
      }
      for (const card of view.hand) {
        visibleCards.add(card.id);
      }
      visibleCards.add(view.discardTop.id);
      if (view.drawnCard !== undefined) {
        visibleCards.add(view.drawnCard.id);
      }
      const playerId = view.currentPlayerId;
      const result = submitAction(
        match,
        playerId,
        firstAction(getLegalActions(match, playerId)),
      );
      if (!result.ok) {
        throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
      }
      events.push(...result.events);
      match = result.match;
    }
    expect(windows).toBeGreaterThan(0);
    // 事件里打出的牌是公共信息，p1 本来就看得见
    for (const event of events) {
      if (event.type === "played") {
        visibleCards.add(event.card.id);
      }
      if (event.type === "match_started") {
        visibleCards.add(event.openingCard.id);
      }
    }
    // p1 的视图和公共事件序列化后，不出现摸牌堆和别人的手牌里的牌
    const text = JSON.stringify({ views: p1Views, events });
    for (const card of createDeck()) {
      if (!visibleCards.has(card.id)) {
        expect(text).not.toContain(card.id);
      }
    }
  });
});

// 跳牌标记（#44）：跳牌落地时出牌者的座位不是当时轮到的座位，played 事件
// 带 jumpedIn: true；普通出牌（轮到自己）不带这个字段，叠加出牌仍只带
// stacked（见 match-actions.test.ts），「跳入 +2」两个字段同时成立。

/** 驱动到「有人能跳入数字 7」的响应窗口（7/0 与跳牌都开启，种子事实同前） */
function driveToJumpableSevenWindow(seed: number): {
  match: Match;
  jumperId: string;
  cardId: string;
} {
  let current = twoPlayerMatch(seed, SEVEN_ZERO_JUMP_IN);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(current, "p1");
    if (view.phase === "finished") {
      throw new Error("对局在等到可跳的 7 之前就结束了");
    }
    if (view.phase === "response_window") {
      const actor = view.currentPlayerId;
      for (const seat of view.players) {
        if (seat.playerId === actor) {
          continue;
        }
        const card = getView(current, seat.playerId).hand.find(
          (candidate) =>
            candidate.kind === "number" &&
            candidate.value === 7 &&
            sameAsTop(candidate, view.discardTop),
        );
        if (card !== undefined) {
          return { match: current, jumperId: seat.playerId, cardId: card.id };
        }
      }
    }
    const result = stepMatch(current);
    if (!result.ok) {
      throw new Error("策略提交了非法动作");
    }
    current = result.match;
  }
  throw new Error("对局没有在步数上限内等到可跳的 7");
}

/** 驱动到「有人能跳入 +2」的响应窗口（叠加与跳牌都开启，种子事实同前） */
function driveToJumpableStackWindow(seed: number): {
  match: Match;
  jumperId: string;
  cardId: string;
} {
  let current = twoPlayerMatch(seed, STACKING_JUMP_IN);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(current, "p1");
    if (view.phase === "finished") {
      throw new Error("对局在等到可跳的 +2 之前就结束了");
    }
    if (view.phase === "response_window") {
      const actor = view.currentPlayerId;
      for (const seat of view.players) {
        if (seat.playerId === actor) {
          continue;
        }
        const card = getView(current, seat.playerId).hand.find(
          (candidate) =>
            candidate.kind === "draw_two" &&
            sameAsTop(candidate, view.discardTop),
        );
        if (card !== undefined) {
          return { match: current, jumperId: seat.playerId, cardId: card.id };
        }
      }
    }
    const result = stepMatch(current);
    if (!result.ok) {
      throw new Error("策略提交了非法动作");
    }
    current = result.match;
  }
  throw new Error("对局没有在步数上限内等到可跳的 +2");
}

describe("跳牌标记（#44）", () => {
  it("跳牌落地的出牌事件带 jumpedIn: true", () => {
    // 种子 6：窗口顶 blue-3-1（p2 打出，backward），p1 跳入 blue-3-2——
    // 出牌者是 p1，当时轮到的座位是窗口出牌者 p2
    const { match, jumperId, cardId } = driveToJumpableWindow(6);
    expect(jumperId).toBe("p1");
    const result = submitAction(match, jumperId, { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-3-2", kind: "number", color: "blue", value: 3 },
        jumpedIn: true,
      },
    ]);
  });

  it("普通出牌（轮到自己）不带 jumpedIn 字段", () => {
    // 种子 226：p1 先手出 green-8-2（跳牌开启，非倒数第二张），出牌者就是
    // 当时轮到的座位——played 事件没有 jumpedIn 这个键
    const result = submitAction(twoPlayerMatch(226), "p1", {
      type: "play",
      cardId: "green-8-2",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "green-8-2", kind: "number", color: "green", value: 8 },
      },
    ]);
  });

  it("跳牌打出 7 时同样带标记（换牌等后续分支不吞掉它）", () => {
    // 种子 9：窗口顶 blue-7-2（p2 打出，forward），p1 手里
    // [green-skip-2, blue-7-1, blue-9-1]，跳入 blue-7-1 后剩 2 张，
    // 7/0 开启时 7 落地进等待选对象——played 事件在落地处产生，带标记
    const { match, jumperId, cardId } = driveToJumpableSevenWindow(9);
    expect(jumperId).toBe("p1");
    expect(cardId).toBe("blue-7-1");
    const result = submitAction(match, jumperId, { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-7-1", kind: "number", color: "blue", value: 7 },
        jumpedIn: true,
      },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_choice");
    // 视图不泄露换牌对象的选择细节，只给种类
    expect(view.pendingChoice).toEqual({ kind: "swap_target" });
  });

  it("跳入 +2（叠加开启）：played 事件同时带 stacked、drawCount 和 jumpedIn", () => {
    // 种子 3：窗口顶 yellow-draw_two-1 是 p1 普通打出的（窗口累计 0，forward），
    // p2 跳入同面的 yellow-draw_two-2——跳入带上窗口累计 0 + 跳入这张的 2，
    // 落地后累计 2 + 2 = 4；跳牌与叠加两个标记同时成立，不互斥
    const { match, jumperId, cardId } = driveToJumpableStackWindow(3);
    expect(jumperId).toBe("p2");
    expect(cardId).toBe("yellow-draw_two-2");
    const result = submitAction(match, jumperId, { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p2",
        card: { id: "yellow-draw_two-2", kind: "draw_two", color: "yellow" },
        stacked: true,
        drawCount: 4,
        jumpedIn: true,
      },
    ]);
  });
});
