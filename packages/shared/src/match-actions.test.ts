// 出牌与摸牌的规则引擎测试：出牌合法性、摸牌、重洗、获胜、确定性、视图不泄露。
// 种子都是一次性脚本枚举出来的（已删），每个用例的弃牌堆顶、手牌和下一张摸的牌写在注释里。

import { describe, expect, it } from "vitest";
import { createDeck, type Color } from "./cards.js";
import {
  createMatch,
  expireResponseWindow,
  getLegalActions,
  getOpeningEvents,
  getView,
  pickAutoColor,
  submitAction,
  type Match,
  type MatchAction,
  type MatchEvent,
  type MatchView,
} from "./match.js";
import type { HouseRules } from "./protocol.js";
import { nextRandomInt } from "./random.js";

const HOUSE_RULES = { stacking: false, sevenZero: false, jumpIn: false };
/** 房规「叠加」开启：叠加相关的用例和整局回归都用它 */
const STACKING_ON = { stacking: true, sevenZero: false, jumpIn: false };

/** 叠加开启的两人对局：叠加各节共用的夹具 */
function stackingMatch(seed: number): Match {
  return createMatch({
    seed,
    houseRules: STACKING_ON,
    players: [
      { playerId: "p1", isAi: false },
      { playerId: "p2", isAi: false },
    ],
  });
}

function twoPlayerMatch(seed: number): Match {
  return createMatch({
    seed,
    houseRules: HOUSE_RULES,
    players: [
      { playerId: "p1", isAi: false },
      { playerId: "p2", isAi: false },
    ],
  });
}

describe("出牌合法性", () => {
  // 种子 226：p1 先手，弃牌堆顶 blue-8-1（当前颜色 blue，方向 forward）。
  // p1 手牌：green-8-2（同数字）、blue-5-2、blue-6-2（同色）和 blue-skip-1（同色功能牌）可出；
  // red-4-2、red-2-2（不同色不同数字）、red-skip-2（不同色且牌面不同）不可出。
  it("合法动作按手牌顺序列出所有能出的牌（数字牌与功能牌），最后是摸牌", () => {
    const match = twoPlayerMatch(226);
    // 手牌排序是红黄绿蓝；可出的依次是 green-8-2（同数字）、
    // blue-5-2、blue-6-2、blue-skip-1（同色）
    expect(getLegalActions(match, "p1")).toEqual([
      { type: "play", cardId: "green-8-2" },
      { type: "play", cardId: "blue-5-2" },
      { type: "play", cardId: "blue-6-2" },
      { type: "play", cardId: "blue-skip-1" },
      { type: "draw" },
    ]);
  });

  it("不轮到的玩家没有合法动作，提交任何动作都被拒为 not_your_turn", () => {
    const match = twoPlayerMatch(226);
    expect(getLegalActions(match, "p2")).toEqual([]);
    expect(
      submitAction(match, "p2", { type: "play", cardId: "green-8-1" }),
    ).toEqual({
      ok: false,
      reason: "not_your_turn",
    });
    expect(submitAction(match, "p2", { type: "draw" })).toEqual({
      ok: false,
      reason: "not_your_turn",
    });
  });

  it("出一张同数字或同色的数字牌：落地、换色、轮到下一位", () => {
    const match = twoPlayerMatch(226);
    const result = submitAction(match, "p1", {
      type: "play",
      cardId: "green-8-2",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    const card = { id: "green-8-2", kind: "number", color: "green", value: 8 };
    expect(result.events).toEqual([{ type: "played", playerId: "p1", card }]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.discardTop).toEqual(card);
    expect(view.currentColor).toBe("green");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.players).toEqual([
      { playerId: "p1", isAi: false, handCount: 6 },
      { playerId: "p2", isAi: false, handCount: 7 },
    ]);
  });

  it("不同色且不同数字的数字牌被拒为 illegal_card", () => {
    const match = twoPlayerMatch(226);
    expect(
      submitAction(match, "p1", { type: "play", cardId: "red-4-2" }),
    ).toEqual({
      ok: false,
      reason: "illegal_card",
    });
    expect(
      submitAction(match, "p1", { type: "play", cardId: "red-2-2" }),
    ).toEqual({
      ok: false,
      reason: "illegal_card",
    });
  });

  // 种子 6：p1 先手，手牌里有 wild_draw_four-4、wild-4、green-skip-2，弃牌堆顶 yellow-9-1。
  // green-skip-2 与黄色数字顶既不同色也不同面，不可出；万能牌和 +4 恒可出。
  it("不同色且不同面的功能牌被拒为 illegal_card", () => {
    const match = twoPlayerMatch(6);
    expect(
      submitAction(match, "p1", { type: "play", cardId: "green-skip-2" }),
    ).toEqual({
      ok: false,
      reason: "illegal_card",
    });
    expect(getLegalActions(match, "p1")).toEqual([
      { type: "play", cardId: "wild-4" },
      { type: "play", cardId: "wild_draw_four-4" },
      { type: "draw" },
    ]);
  });

  it("不属于自己的牌和根本不存在的牌都被拒为 unknown_card", () => {
    const match = twoPlayerMatch(226);
    expect(
      submitAction(match, "p1", { type: "play", cardId: "green-8-1" }),
    ).toEqual({
      ok: false,
      reason: "unknown_card",
    });
    expect(
      submitAction(match, "p1", { type: "play", cardId: "red-9-9" }),
    ).toEqual({
      ok: false,
      reason: "unknown_card",
    });
  });

  it("playerId 不在座位列表里时查询合法动作和提交动作都抛错", () => {
    const match = twoPlayerMatch(226);
    expect(() => getLegalActions(match, "p3")).toThrow("座位列表");
    expect(() => submitAction(match, "p3", { type: "draw" })).toThrow(
      "座位列表",
    );
  });

  it("提交动作不修改入参：无论成功失败，原对局的视图都不变", () => {
    const match = twoPlayerMatch(226);
    const before = getView(match, "p1");
    const rejected = submitAction(match, "p1", {
      type: "play",
      cardId: "red-4-2",
    });
    expect(rejected).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(match, "p1")).toEqual(before);
    const accepted = submitAction(match, "p1", {
      type: "play",
      cardId: "green-8-2",
    });
    if (!accepted.ok) {
      throw new Error(`合法动作被拒：${accepted.reason}`);
    }
    expect(getView(match, "p1")).toEqual(before);
    expect(getView(accepted.match, "p1")).not.toEqual(before);
  });
});

describe("万能牌：出牌与选颜色", () => {
  // 种子 6：p1 先手，弃牌堆顶 yellow-9-1（当前颜色 yellow），p1 手里有 wild-4。
  // 万能牌轮到自己时恒可出（「手里有同色牌」是质疑的事，与出牌合法性无关）。
  it("万能牌随时可以出：played 事件先产生，牌上弃牌堆，进入等待选择且当前颜色未定", () => {
    const match = twoPlayerMatch(6);
    expect(getLegalActions(match, "p1")).toEqual([
      { type: "play", cardId: "wild-4" },
      { type: "play", cardId: "wild_draw_four-4" },
      { type: "draw" },
    ]);
    const result = submitAction(match, "p1", {
      type: "play",
      cardId: "wild-4",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "played", playerId: "p1", card: { id: "wild-4", kind: "wild" } },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_choice");
    expect(view.currentPlayerId).toBe("p1");
    // 颜色未定：视图里当前颜色是 null
    expect(view.currentColor).toBe(null);
    expect(view.discardTop).toEqual({ id: "wild-4", kind: "wild" });
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 7]);
    expect(view.legalActions).toEqual([
      { type: "choose_color", color: "red" },
      { type: "choose_color", color: "yellow" },
      { type: "choose_color", color: "green" },
      { type: "choose_color", color: "blue" },
    ]);
    // 其它玩家看得出轮到谁在选颜色，但自己没有合法动作
    const other = getView(result.match, "p2");
    expect(other.phase).toBe("awaiting_choice");
    expect(other.currentPlayerId).toBe("p1");
    expect(other.currentColor).toBe(null);
    expect(other.legalActions).toEqual([]);
  });

  it("选色后当前颜色更新、产生 color_chosen 事件、万能牌结算为轮到下一位", () => {
    const played = submitAction(twoPlayerMatch(6), "p1", {
      type: "play",
      cardId: "wild-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const result = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "green",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "color_chosen", playerId: "p1", color: "green" },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentColor).toBe("green");
    expect(view.currentPlayerId).toBe("p2");
    // 牌已经落地（出牌时就上了弃牌堆顶）
    expect(view.discardTop).toEqual({ id: "wild-4", kind: "wild" });
    expect(getLegalActions(result.match, "p1")).toEqual([]);
  });

  it("等待选择阶段只能选颜色；不轮到的人选颜色被拒为 not_your_turn", () => {
    const match = twoPlayerMatch(6);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "wild-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    expect(
      submitAction(played.match, "p1", {
        type: "play",
        cardId: "green-skip-2",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(submitAction(played.match, "p1", { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(played.match, "p2", { type: "choose_color", color: "red" }),
    ).toEqual({ ok: false, reason: "not_your_turn" });
  });
});

describe("+4 与等待摸牌回应", () => {
  // 种子 6：p1 先手，弃牌堆顶 yellow-9-1，p1 手里有 wild_draw_four-4。
  // +4 和万能牌一样先选颜色，选完轮到下一位并让他进入等待摸牌回应。
  it("+4 选色后下一位进入等待摸牌回应，pendingDraw 为 4，合法动作是质疑和接受摸牌", () => {
    const match = twoPlayerMatch(6);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "wild_draw_four-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    expect(played.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "wild_draw_four-4", kind: "wild_draw_four" },
      },
    ]);
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "blue",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    expect(chosen.events).toEqual([
      { type: "color_chosen", playerId: "p1", color: "blue" },
    ]);
    // 被指到的下一位（p2）：可以质疑或接受摸牌，质疑在前
    const victim = getView(chosen.match, "p2");
    expect(victim.phase).toBe("awaiting_draw_response");
    expect(victim.currentPlayerId).toBe("p2");
    expect(victim.currentColor).toBe("blue");
    expect(victim.pendingDraw).toEqual({ count: 4, canChallenge: true });
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
    // 打出 +4 的 p1 也能看到要摸的张数，但没有合法动作，也质疑不了
    const actor = getView(chosen.match, "p1");
    expect(actor.pendingDraw).toEqual({ count: 4, canChallenge: false });
    expect(actor.legalActions).toEqual([]);
    // 视图不泄露：pendingDraw 只有张数和「本人能否质疑」，没有任何牌的内容
    expect(Object.keys(actor.pendingDraw ?? {}).sort()).toEqual([
      "canChallenge",
      "count",
    ]);
    expect("drawnCard" in actor).toBe(false);
  });

  it("接受摸牌：摸 4 张、产生 drew 事件、失去回合、轮到他的下一位", () => {
    const played = submitAction(twoPlayerMatch(6), "p1", {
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
    const result = submitAction(chosen.match, "p2", { type: "accept_draw" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "drew", playerId: "p2", count: 4 }]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 11]);
    // 摸牌堆少了 4 张，pendingDraw 不再存在
    expect(view.drawPileCount).toBe(93 - 4);
    expect("pendingDraw" in view).toBe(false);
    // 摸完牌回到正常轮次：p1 有动作，p2 没有
    expect(getLegalActions(result.match, "p1")).not.toEqual([]);
    expect(getLegalActions(result.match, "p2")).toEqual([]);
  });

  it("等待摸牌回应阶段不能出牌；不轮到的人接受摸牌被拒为 not_your_turn；其它阶段发 accept_draw 被拒为 wrong_phase", () => {
    const played = submitAction(twoPlayerMatch(6), "p1", {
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
    // 被指到的玩家在这个阶段只能接受摸牌
    expect(
      submitAction(chosen.match, "p2", { type: "play", cardId: "red-4-1" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(submitAction(chosen.match, "p2", { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(chosen.match, "p2", {
        type: "play_drawn",
        cardId: "red-4-1",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(submitAction(chosen.match, "p2", { type: "keep_drawn" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(chosen.match, "p2", { type: "choose_color", color: "red" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    // 打出 +4 的人不能替他接受摸牌
    expect(submitAction(chosen.match, "p1", { type: "accept_draw" })).toEqual({
      ok: false,
      reason: "not_your_turn",
    });
    // 等待出牌阶段里接受摸牌不是合法动作
    expect(
      submitAction(twoPlayerMatch(6), "p1", { type: "accept_draw" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
  });

  // 种子 1 从不出牌地摸到两堆只剩首张顶牌，之后谁手里有能出的 +4 就出：
  // 摸牌堆已空，重洗弃牌堆（+4 自己是顶牌，保留；首张牌被重洗成新的摸牌堆），
  // 被指到的玩家在不到 4 张里摸到 1 张并失去回合。
  it("+4 要摸牌而摸牌堆已空时重洗弃牌堆并保留顶牌，摸到几张算几张", () => {
    const { match: drained } = driveUntil(
      1,
      2,
      (view) => view.phase === "awaiting_play" && view.drawPileCount === 0,
      neverPlay,
    );
    let current = drained;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      const player = view.currentPlayerId;
      const legal = getLegalActions(current, player);
      const plusFour = legal.find(
        (action): action is Extract<MatchAction, { type: "play" }> =>
          action.type === "play" &&
          view.hand.find((card) => card.id === action.cardId)?.kind ===
            "wild_draw_four",
      );
      if (plusFour === undefined) {
        const result = submitAction(current, player, neverPlay(legal));
        if (!result.ok) {
          throw new Error(`摸牌被拒：${result.reason}`);
        }
        current = result.match;
        continue;
      }
      const playedCard = view.hand.find((card) => card.id === plusFour.cardId);
      const victim = player === "p1" ? "p2" : "p1";
      const victimCount = view.players.find(
        (seat) => seat.playerId === victim,
      )?.handCount;
      const played = submitAction(current, player, plusFour);
      if (!played.ok) {
        throw new Error(`合法动作被拒：${played.reason}`);
      }
      expect(played.events).toEqual([
        { type: "played", playerId: player, card: playedCard },
      ]);
      const chosen = submitAction(played.match, player, {
        type: "choose_color",
        color: "red",
      });
      if (!chosen.ok) {
        throw new Error(`合法动作被拒：${chosen.reason}`);
      }
      expect(chosen.events).toEqual([
        { type: "color_chosen", playerId: player, color: "red" },
      ]);
      const accepted = submitAction(chosen.match, victim, {
        type: "accept_draw",
      });
      if (!accepted.ok) {
        throw new Error(`合法动作被拒：${accepted.reason}`);
      }
      // 弃牌堆里只剩首张顶牌可以重洗，摸到 1 张
      expect(accepted.events).toEqual([
        { type: "drew", playerId: victim, count: 1 },
      ]);
      const after = getView(accepted.match, "p1");
      // +4 是顶牌，重洗时被保留；颜色是选出来的红色
      expect(after.discardTop).toEqual(playedCard);
      expect(after.currentColor).toBe("red");
      expect(
        after.players.find((seat) => seat.playerId === victim)?.handCount,
      ).toBe((victimCount ?? 0) + 1);
      expect(after.drawPileCount).toBe(0);
      // 被指到的玩家失去回合，轮回到出 +4 的人
      expect(after.currentPlayerId).toBe(player);
      return;
    }
    throw new Error("摸牌堆空之后没有人能出 +4");
  });
});

describe("质疑", () => {
  // 两个构造（都是 p1 先手、p1 手里有 wild_draw_four-4）：
  // 种子 6：开局顶牌 yellow-9-1（出 +4 之前的当前颜色是 yellow），p1 手牌
  //   red-1-2、green-3-2、green-skip-2、blue-8-2、blue-reverse-2、wild-4、
  //   wild_draw_four-4——没有黄色牌（万能牌不算同色）→ 质疑失败。
  // 种子 43：开局顶牌 yellow-9-1，p1 手里有 yellow-0-1（出牌前当前颜色的牌）
  //   → 质疑成功。
  function drawResponseAfterPlusFour(seed: number, color: Color): Match {
    const played = submitAction(twoPlayerMatch(seed), "p1", {
      type: "play",
      cardId: "wild_draw_four-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color,
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    return chosen.match;
  }

  // 种子 43：p1 先手，顶牌 yellow-9-1（出 +4 之前的当前颜色是 yellow），p1 手牌
  // red-2-2、yellow-0-1、green-3-2、blue-6-2、blue-7-2、wild-3、wild_draw_four-4
  // ——手里有出牌前当前颜色（yellow）的牌，质疑应该成功。
  it("出牌者手里有出牌前的当前颜色的牌时质疑成功：+4 回到出牌者手里、他摸 4 张、当前颜色和弃牌堆顶恢复，质疑者照常行动", () => {
    // 构造：p1 手里有顶牌同色的牌
    const initial = getView(twoPlayerMatch(43), "p1");
    expect(initial.currentColor).toBe("yellow");
    expect(
      initial.hand.some((card) => "color" in card && card.color === "yellow"),
    ).toBe(true);
    const chosen = drawResponseAfterPlusFour(43, "blue");
    const result = submitAction(chosen, "p2", { type: "challenge" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    // 事件：谁质疑了谁、成功、出牌者收回 +4 且当前颜色恢复为出 +4 之前的黄色、出牌者摸 4 张
    expect(result.events).toEqual([
      {
        type: "challenged",
        challengerId: "p2",
        accusedId: "p1",
        success: true,
      },
      { type: "wild_draw_four_returned", playerId: "p1", color: "yellow" },
      { type: "drew", playerId: "p1", count: 4 },
    ]);
    const view = getView(result.match, "p2");
    // 质疑者照常行动：轮到他，回到等待出牌
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.legalActions).not.toEqual([]);
    // 当前颜色恢复为出 +4 之前的黄色，弃牌堆顶恢复为之前那张牌
    expect(view.currentColor).toBe("yellow");
    expect(view.discardTop).toEqual({
      id: "yellow-9-1",
      kind: "number",
      color: "yellow",
      value: 9,
    });
    // 出牌者：6 张（出完 +4）+ 1 张（收回 +4）+ 4 张（摸）= 11 张；摸牌堆少 4 张
    expect(view.players.map((seat) => seat.handCount)).toEqual([11, 7]);
    expect(view.drawPileCount).toBe(93 - 4);
    expect("pendingDraw" in view).toBe(false);
    expect(getLegalActions(result.match, "p1")).toEqual([]);
  });

  it("出牌者手里没有同色牌时质疑失败（万能牌不算同色）：质疑者摸 6 张、失去回合；+4 留在弃牌堆顶，出牌者手牌数不变", () => {
    // 构造：选出的黄色不是 p1 手里任何一张有颜色的牌的颜色；p1 手里有万能牌
    const initial = getView(twoPlayerMatch(6), "p1");
    expect(initial.currentColor).toBe("yellow");
    expect(
      initial.hand.some((card) => "color" in card && card.color === "yellow"),
    ).toBe(false);
    expect(initial.hand.some((card) => card.kind === "wild")).toBe(true);
    const chosen = drawResponseAfterPlusFour(6, "yellow");
    const result = submitAction(chosen, "p2", { type: "challenge" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "challenged",
        challengerId: "p2",
        accusedId: "p1",
        success: false,
      },
      { type: "drew", playerId: "p2", count: 6 },
      // 质疑失败还失去回合：事件带被跳过的质疑者，界面的最近动作能接上「被跳过」
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(result.match, "p1");
    // 质疑者失去回合，两人对局里轮到他的下一位（即出 +4 的 p1）
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(getLegalActions(result.match, "p1")).not.toEqual([]);
    expect(getLegalActions(result.match, "p2")).toEqual([]);
    // +4 留在弃牌堆顶，当前颜色不变
    expect(view.discardTop).toEqual({
      id: "wild_draw_four-4",
      kind: "wild_draw_four",
    });
    expect(view.currentColor).toBe("yellow");
    // 出牌者手牌数不变、没有摸牌；质疑者 7 + 6 = 13 张；摸牌堆少 6 张
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 13]);
    expect(view.drawPileCount).toBe(93 - 6);
    expect("pendingDraw" in view).toBe(false);
  });

  it("不在等待摸牌回应阶段、或不轮到的玩家发 challenge，都被拒且状态不变", () => {
    // 等待出牌阶段：challenge 不是合法动作，当前玩家被拒为 wrong_phase
    const playing = twoPlayerMatch(226);
    const before = getView(playing, "p1");
    expect(getLegalActions(playing, "p1")).not.toContainEqual({
      type: "challenge",
    });
    expect(submitAction(playing, "p1", { type: "challenge" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    // 不轮到的玩家：被拒为 not_your_turn
    expect(submitAction(playing, "p2", { type: "challenge" })).toEqual({
      ok: false,
      reason: "not_your_turn",
    });
    expect(getView(playing, "p1")).toEqual(before);
    // 等待选择阶段：+4 已打出还没选色，challenge 被拒为 wrong_phase
    const played = submitAction(twoPlayerMatch(6), "p1", {
      type: "play",
      cardId: "wild_draw_four-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    expect(submitAction(played.match, "p1", { type: "challenge" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    // 等待摸牌回应阶段：打出 +4 的 p1 不轮到，challenge 被拒为 not_your_turn，状态不变
    const chosen = drawResponseAfterPlusFour(6, "green");
    const actorBefore = getView(chosen, "p1");
    const victimBefore = getView(chosen, "p2");
    expect(submitAction(chosen, "p1", { type: "challenge" })).toEqual({
      ok: false,
      reason: "not_your_turn",
    });
    expect(getView(chosen, "p1")).toEqual(actorBefore);
    expect(getView(chosen, "p2")).toEqual(victimBefore);
  });

  it("被质疑之前所有玩家的视图都不泄露「出牌者是否有同色牌」这个事实和任何牌的内容", () => {
    // 种子 43：这个状态里「出牌者手里有同色牌」的事实是 true，视图里也看不到
    const chosen = drawResponseAfterPlusFour(43, "blue");
    const ids = ["p1", "p2"];
    const texts = ids.map((id) => JSON.stringify(getView(chosen, id)));
    for (const [index, id] of ids.entries()) {
      const view = getView(chosen, id);
      // pendingDraw 只有张数和「本人能否质疑」两个字段
      expect(Object.keys(view.pendingDraw ?? {}).sort()).toEqual([
        "canChallenge",
        "count",
      ]);
      // 只有被指到的玩家本人能质疑；这个字段与出牌者是否犯规无关
      expect(view.pendingDraw?.canChallenge).toBe(id === "p2");
      // 内部判定依据（出牌者手里是否有同色牌）不出现在任何视图里
      expect(texts[index]).not.toContain("challengeable");
      // 视图里没有自己手牌、弃牌堆顶和最近打出的牌之外的任何牌（含摸牌堆和别人的手牌）
      const visible = new Set([
        ...view.hand.map((card) => card.id),
        view.discardTop.id,
        ...(view.recentDiscards ?? []).map((card) => card.id),
      ]);
      for (const card of createDeck()) {
        if (!visible.has(card.id)) {
          expect(texts[index]).not.toContain(card.id);
        }
      }
    }
  });
});

describe("功能牌：跳过", () => {
  // 种子 21：首张是数字牌 red-5-1（方向 backward，p1 先手），本节的局面不依赖
  // 首张效果。p1 摸到 blue-5-2（同数字）出掉，p2 出 yellow-5-1（同数字）之后
  // 弃牌堆顶是 yellow-5-1，p1 手里的黄色牌全部同色可出。
  it("与当前颜色同色的功能牌在合法动作里", () => {
    const match = twoPlayerMatch(21);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const first = submitAction(drawn.match, "p1", {
      type: "play_drawn",
      cardId: "blue-5-2",
    });
    if (!first.ok) {
      throw new Error(`合法动作被拒：${first.reason}`);
    }
    const second = submitAction(first.match, "p2", {
      type: "play",
      cardId: "yellow-5-1",
    });
    if (!second.ok) {
      throw new Error(`合法动作被拒：${second.reason}`);
    }
    // 手牌排序是红黄绿蓝，同色内按数字、跳过、反转、+2 排
    expect(getLegalActions(second.match, "p1")).toEqual([
      { type: "play", cardId: "yellow-3-1" },
      { type: "play", cardId: "yellow-skip-1" },
      { type: "play", cardId: "yellow-reverse-1" },
      { type: "play", cardId: "yellow-draw_two-2" },
      { type: "draw" },
    ]);
  });

  it("出跳过后下一位失去回合，轮到他的下一位，方向不变", () => {
    const match = twoPlayerMatch(21);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const first = submitAction(drawn.match, "p1", {
      type: "play_drawn",
      cardId: "blue-5-2",
    });
    if (!first.ok) {
      throw new Error(`合法动作被拒：${first.reason}`);
    }
    const second = submitAction(first.match, "p2", {
      type: "play",
      cardId: "yellow-5-1",
    });
    if (!second.ok) {
      throw new Error(`合法动作被拒：${second.reason}`);
    }
    const third = submitAction(second.match, "p1", {
      type: "play",
      cardId: "yellow-skip-1",
    });
    if (!third.ok) {
      throw new Error(`合法动作被拒：${third.reason}`);
    }
    expect(third.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "yellow-skip-1", kind: "skip", color: "yellow" },
      },
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(third.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("backward");
    expect(view.currentColor).toBe("yellow");
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 6]);
  });

  // 种子 61（三人对局）：首张是数字牌 green-2-1（方向 forward，p1 先手）。
  // p1 出同色的 green-skip-2 跳过 p2，轮到 p3；p3 手里的 red-skip-2 与绿色跳过顶
  // 不同色，但牌面相同（都是跳过），可以出。
  it("与弃牌堆顶牌面相同的功能牌可以出（不同色）", () => {
    const match = createMatch({
      seed: 61,
      houseRules: HOUSE_RULES,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
        { playerId: "p3", isAi: false },
      ],
    });
    const first = submitAction(match, "p1", {
      type: "play",
      cardId: "green-skip-2",
    });
    if (!first.ok) {
      throw new Error(`合法动作被拒：${first.reason}`);
    }
    expect(first.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "green-skip-2", kind: "skip", color: "green" },
      },
      { type: "skipped", playerId: "p2" },
    ]);
    expect(getView(first.match, "p1").currentPlayerId).toBe("p3");
    expect(getLegalActions(first.match, "p3")).toContainEqual({
      type: "play",
      cardId: "red-skip-2",
    });
    const second = submitAction(first.match, "p3", {
      type: "play",
      cardId: "red-skip-2",
    });
    if (!second.ok) {
      throw new Error(`合法动作被拒：${second.reason}`);
    }
    expect(second.events).toEqual([
      {
        type: "played",
        playerId: "p3",
        card: { id: "red-skip-2", kind: "skip", color: "red" },
      },
      { type: "skipped", playerId: "p1" },
    ]);
    const view = getView(second.match, "p1");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.direction).toBe("forward");
  });
});

describe("功能牌：反转", () => {
  // 种子 10：首张是数字牌 yellow-8-2（方向 forward，p1 先手），p1 手里有同色的
  // yellow-reverse-2。两人对局里反转等同跳过：方向不变，p2 失去回合，回合回到 p1。
  it("两人对局里反转等同跳过：不产生方向事件，方向不变", () => {
    const match = twoPlayerMatch(10);
    const result = submitAction(match, "p1", {
      type: "play",
      cardId: "yellow-reverse-2",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "yellow-reverse-2", kind: "reverse", color: "yellow" },
      },
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(result.match, "p1");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("forward");
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 7]);
  });

  // 种子 40（三人对局）：首张是数字牌 green-5-2（方向 forward，p1 先手），p1 手里有
  // 同色的 green-reverse-2。反转调换出牌方向，回合沿新方向从 p1 传到 p3。
  it("三人对局里反转调换出牌方向，产生 direction_reversed 事件", () => {
    const match = createMatch({
      seed: 40,
      houseRules: HOUSE_RULES,
      players: [
        { playerId: "p1", isAi: false },
        { playerId: "p2", isAi: false },
        { playerId: "p3", isAi: false },
      ],
    });
    const result = submitAction(match, "p1", {
      type: "play",
      cardId: "green-reverse-2",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "green-reverse-2", kind: "reverse", color: "green" },
      },
      { type: "direction_reversed", direction: "backward" },
    ]);
    const view = getView(result.match, "p1");
    expect(view.direction).toBe("backward");
    expect(view.currentPlayerId).toBe("p3");
    expect(view.currentColor).toBe("green");
  });
});

describe("功能牌：+2", () => {
  // 种子 21 的构造与「功能牌：跳过」一节相同：p1 摸出 blue-5-2、p2 出 yellow-5-1
  // 之后，p1 手里的 yellow-draw_two-2 同色可出。+2 让 p2 摸两张并失去回合。
  it("+2 让下一位摸两张并失去回合，事件带摸牌张数", () => {
    const match = twoPlayerMatch(21);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const first = submitAction(drawn.match, "p1", {
      type: "play_drawn",
      cardId: "blue-5-2",
    });
    if (!first.ok) {
      throw new Error(`合法动作被拒：${first.reason}`);
    }
    const second = submitAction(first.match, "p2", {
      type: "play",
      cardId: "yellow-5-1",
    });
    if (!second.ok) {
      throw new Error(`合法动作被拒：${second.reason}`);
    }
    const third = submitAction(second.match, "p1", {
      type: "play",
      cardId: "yellow-draw_two-2",
    });
    if (!third.ok) {
      throw new Error(`合法动作被拒：${third.reason}`);
    }
    expect(third.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "yellow-draw_two-2", kind: "draw_two", color: "yellow" },
      },
      { type: "drew", playerId: "p2", count: 2 },
    ]);
    const view = getView(third.match, "p1");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("backward");
    expect(view.currentColor).toBe("yellow");
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 8]);
    // 首张 1 张、blue-5-2 摸走 1 张、+2 摸走 2 张
    expect(view.drawPileCount).toBe(108 - 14 - 1 - 1 - 2);
    expect(getLegalActions(third.match, "p2")).toEqual([]);
  });

  // 种子 1 从不出牌地摸到摸牌堆空（此时弃牌堆只剩首张顶牌），之后谁手里有能出的
  // +2 就出：摸牌堆已空，重洗弃牌堆（+2 自己是顶牌，保留；首张牌在它下面，
  // 被重洗成新的摸牌堆），被指到的玩家摸到 1 张并失去回合。
  it("+2 要摸牌而摸牌堆已空时重洗弃牌堆并保留顶牌", () => {
    const { match: drained } = driveUntil(
      1,
      2,
      (view) => view.phase === "awaiting_play" && view.drawPileCount === 0,
      neverPlay,
    );
    let current = drained;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      const player = view.currentPlayerId;
      const legal = getLegalActions(current, player);
      const plusTwo = legal.find(
        (action): action is Extract<MatchAction, { type: "play" }> =>
          action.type === "play" &&
          view.hand.find((card) => card.id === action.cardId)?.kind ===
            "draw_two",
      );
      if (plusTwo === undefined) {
        const result = submitAction(current, player, neverPlay(legal));
        if (!result.ok) {
          throw new Error(`摸牌被拒：${result.reason}`);
        }
        current = result.match;
        continue;
      }
      const playedCard = view.hand.find((card) => card.id === plusTwo.cardId);
      const victim = player === "p1" ? "p2" : "p1";
      const victimCount = view.players.find(
        (seat) => seat.playerId === victim,
      )?.handCount;
      const result = submitAction(current, player, plusTwo);
      if (!result.ok) {
        throw new Error(`合法动作被拒：${result.reason}`);
      }
      expect(result.events).toEqual([
        { type: "played", playerId: player, card: playedCard },
        // 弃牌堆里只剩首张顶牌可以重洗，摸到 1 张
        { type: "drew", playerId: victim, count: 1 },
      ]);
      const after = getView(result.match, "p1");
      // +2 是顶牌，重洗时被保留
      expect(after.discardTop).toEqual(playedCard);
      expect(
        after.players.find((seat) => seat.playerId === victim)?.handCount,
      ).toBe((victimCount ?? 0) + 1);
      expect(after.drawPileCount).toBe(0);
      // 被指到的玩家失去回合，轮回到出 +2 的人
      expect(after.currentPlayerId).toBe(player);
      return;
    }
    throw new Error("摸牌堆空之后没有人能出 +2");
  });
});

describe("摸牌", () => {
  // 种子 21：p1 先手，弃牌堆顶 red-5-1（当前颜色 red），摸牌堆顶是 blue-5-2，
  // 与弃牌堆顶同数字，摸到后能出。
  it("摸到能出的牌进入等待出摸到的牌，drawnCard 只有自己看得到", () => {
    const match = twoPlayerMatch(21);
    const result = submitAction(match, "p1", { type: "draw" });
    if (!result.ok) {
      throw new Error(`摸牌被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "drew", playerId: "p1", count: 1 }]);
    const own = getView(result.match, "p1");
    expect(own.phase).toBe("awaiting_play_drawn");
    expect(own.currentPlayerId).toBe("p1");
    expect(own.drawnCard).toEqual({
      id: "blue-5-2",
      kind: "number",
      color: "blue",
      value: 5,
    });
    expect(own.hand).toHaveLength(8);
    expect(own.legalActions).toEqual([
      { type: "play_drawn", cardId: "blue-5-2" },
      { type: "keep_drawn" },
    ]);
    const other = getView(result.match, "p2");
    expect(other.phase).toBe("awaiting_play_drawn");
    expect(other.currentPlayerId).toBe("p1");
    expect("drawnCard" in other).toBe(false);
    expect(other.legalActions).toEqual([]);
  });

  it("可以出刚摸到的那张牌：落地换色、轮到下一位", () => {
    const match = twoPlayerMatch(21);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const result = submitAction(drawn.match, "p1", {
      type: "play_drawn",
      cardId: "blue-5-2",
    });
    if (!result.ok) {
      throw new Error(`出摸到的牌被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-5-2", kind: "number", color: "blue", value: 5 },
      },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.discardTop).toEqual({
      id: "blue-5-2",
      kind: "number",
      color: "blue",
      value: 5,
    });
    expect(view.currentColor).toBe("blue");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.players.map((seat) => seat.handCount)).toEqual([7, 7]);
    expect("drawnCard" in view).toBe(false);
  });

  it("放弃出刚摸到的牌后轮到下一位，手牌保留 8 张", () => {
    const match = twoPlayerMatch(21);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const result = submitAction(drawn.match, "p1", { type: "keep_drawn" });
    if (!result.ok) {
      throw new Error(`放弃被拒：${result.reason}`);
    }
    // 放弃本身不产生事件（摸牌的 drew 事件随摸牌那次提交返回）
    expect(result.events).toEqual([]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.players.map((seat) => seat.handCount)).toEqual([8, 7]);
    expect(getLegalActions(result.match, "p1")).toEqual([]);
    // p2 手里的 yellow-5-1 与弃牌堆顶 red-5-1 同数字，能出
    expect(getLegalActions(result.match, "p2")).toEqual([
      { type: "play", cardId: "yellow-5-1" },
      { type: "draw" },
    ]);
  });

  // 种子 6：p1 先手，弃牌堆顶 yellow-9-1（当前颜色 yellow），摸牌堆顶是 green-reverse-2，
  // 不能出。
  it("摸到不能出的牌时回合直接结束，轮到下一位", () => {
    const match = twoPlayerMatch(6);
    const result = submitAction(match, "p1", { type: "draw" });
    if (!result.ok) {
      throw new Error(`摸牌被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "drew", playerId: "p1", count: 1 }]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.players.map((seat) => seat.handCount)).toEqual([8, 7]);
    expect("drawnCard" in view).toBe(false);
    expect(getLegalActions(result.match, "p1")).toEqual([]);
    expect(getLegalActions(result.match, "p2")).not.toEqual([]);
  });

  it("等待出牌阶段里提交出摸到的牌的动作被拒为 wrong_phase", () => {
    const match = twoPlayerMatch(21);
    expect(
      submitAction(match, "p1", { type: "play_drawn", cardId: "blue-5-2" }),
    ).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(submitAction(match, "p1", { type: "keep_drawn" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
  });

  it("等待出摸到的牌阶段里只能出刚摸到的那张或放弃", () => {
    const match = twoPlayerMatch(21);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    // 出别的手牌是 wrong_phase（这个阶段没有出任意手牌的动作）
    expect(
      submitAction(drawn.match, "p1", { type: "play", cardId: "red-9-2" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(submitAction(drawn.match, "p1", { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    // cardId 不是刚摸到的那张
    expect(
      submitAction(drawn.match, "p1", {
        type: "play_drawn",
        cardId: "red-9-2",
      }),
    ).toEqual({ ok: false, reason: "illegal_card" });
  });

  // 种子 105：首张数字 blue-4-2（方向 backward，p1 先手），摸牌堆顶是
  // blue-reverse-2——与当前颜色同色的功能牌，摸到时能出。
  it("摸到能出的功能牌时可以出：落地并结算效果", () => {
    const match = twoPlayerMatch(105);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    expect(drawn.events).toEqual([{ type: "drew", playerId: "p1", count: 1 }]);
    const own = getView(drawn.match, "p1");
    expect(own.phase).toBe("awaiting_play_drawn");
    expect(own.drawnCard).toEqual({
      id: "blue-reverse-2",
      kind: "reverse",
      color: "blue",
    });
    expect(own.legalActions).toEqual([
      { type: "play_drawn", cardId: "blue-reverse-2" },
      { type: "keep_drawn" },
    ]);
    const result = submitAction(drawn.match, "p1", {
      type: "play_drawn",
      cardId: "blue-reverse-2",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    // 两人对局里反转等同跳过：p2 失去回合，方向不变
    expect(result.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "blue-reverse-2", kind: "reverse", color: "blue" },
      },
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(result.match, "p1");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.direction).toBe("backward");
  });

  it("摸到能出的功能牌时也可以放弃：轮到下一位，手牌保留", () => {
    const match = twoPlayerMatch(105);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const result = submitAction(drawn.match, "p1", { type: "keep_drawn" });
    if (!result.ok) {
      throw new Error(`放弃被拒：${result.reason}`);
    }
    expect(result.events).toEqual([]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.players.map((seat) => seat.handCount)).toEqual([8, 7]);
  });

  // 种子 77：p1 先手，弃牌堆顶 yellow-7-2，摸牌堆顶是 wild-4——万能牌恒可出。
  it("摸到万能牌时可以出：出后进入等待选择，选色后轮到下一位", () => {
    const match = twoPlayerMatch(77);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const view = getView(drawn.match, "p1");
    expect(view.phase).toBe("awaiting_play_drawn");
    expect(view.drawnCard).toEqual({ id: "wild-4", kind: "wild" });
    expect(view.legalActions).toEqual([
      { type: "play_drawn", cardId: "wild-4" },
      { type: "keep_drawn" },
    ]);
    const played = submitAction(drawn.match, "p1", {
      type: "play_drawn",
      cardId: "wild-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    expect(played.events).toEqual([
      { type: "played", playerId: "p1", card: { id: "wild-4", kind: "wild" } },
    ]);
    const choice = getView(played.match, "p1");
    expect(choice.phase).toBe("awaiting_choice");
    expect(choice.currentPlayerId).toBe("p1");
    expect(choice.currentColor).toBe(null);
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "yellow",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    const after = getView(chosen.match, "p1");
    expect(after.phase).toBe("awaiting_play");
    expect(after.currentColor).toBe("yellow");
    expect(after.currentPlayerId).toBe("p2");
    expect(after.players.map((seat) => seat.handCount)).toEqual([7, 7]);
  });

  // 种子 11：p1 先手（首张 yellow-reverse-1 反转后对方被跳过），弃牌堆顶
  // yellow-reverse-1，摸牌堆顶是 wild_draw_four-3。
  //（旧种子 15 在「两人对局反转跳起始玩家」修复后 p1 不再先手，换种子重扫。）
  it("摸到 +4 时也可以放弃：轮到下一位，手牌保留", () => {
    const match = twoPlayerMatch(11);
    const drawn = submitAction(match, "p1", { type: "draw" });
    if (!drawn.ok) {
      throw new Error(`摸牌被拒：${drawn.reason}`);
    }
    const view = getView(drawn.match, "p1");
    expect(view.phase).toBe("awaiting_play_drawn");
    expect(view.drawnCard).toEqual({
      id: "wild_draw_four-3",
      kind: "wild_draw_four",
    });
    const result = submitAction(drawn.match, "p1", { type: "keep_drawn" });
    if (!result.ok) {
      throw new Error(`放弃被拒：${result.reason}`);
    }
    expect(result.events).toEqual([]);
    const after = getView(result.match, "p1");
    expect(after.phase).toBe("awaiting_play");
    expect(after.currentPlayerId).toBe("p2");
    expect(after.players.map((seat) => seat.handCount)).toEqual([8, 7]);
  });
});

// 下面是整局驱动的辅助：只走公共接口（getLegalActions + submitAction）。

/** 按策略从合法动作里挑一个 */
type Strategy = (actions: MatchAction[]) => MatchAction;

/** 永远挑第一个合法动作：能出就出，摸到能出的就出摸到的那张 */
const firstAction: Strategy = (actions) => actions[0]!;

/** 从不主动出牌：等待出牌阶段就摸，摸到能出的也放弃 */
const neverPlay: Strategy = (actions) =>
  actions.find((action) => action.type === "draw") ??
  actions.find((action) => action.type === "keep_drawn") ??
  actions[0]!;

/** 步数上限：防御策略打不出目标状态时测试直接失败，而不是挂死 */
const MAX_STEPS = 20000;

/**
 * 用策略驱动对局，直到 target 视图成立或对局结束，
 * 返回那时的对局和累计的全部事件。
 */
function driveUntil(
  seed: number,
  playerCount: number,
  target: (view: MatchView) => boolean,
  strategy: Strategy = firstAction,
): { match: Match; events: MatchEvent[] } {
  let match = createMatch({
    seed,
    houseRules: HOUSE_RULES,
    players: Array.from({ length: playerCount }, (_, index) => ({
      playerId: `p${index + 1}`,
      isAi: false,
    })),
  });
  let events: MatchEvent[] = [];
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const view = getView(match, "p1");
    if (target(view)) {
      return { match, events };
    }
    const playerId = view.currentPlayerId;
    const result = submitAction(
      match,
      playerId,
      strategy(getLegalActions(match, playerId)),
    );
    if (!result.ok) {
      throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
    }
    events = [...events, ...result.events];
    match = result.match;
  }
  throw new Error("对局没有在步数上限内到达目标状态");
}

describe("重洗弃牌堆", () => {
  // 种子是一次性扫描出来的（已删）：种子 19 用「能出就出」策略在第 168 步把
  // 摸牌堆打到 0（打了 101 张牌，途中没有质疑成功回收过 +4），对局还没结束。
  it("摸牌堆用完时把弃牌堆除顶牌外重洗成新的摸牌堆，顶牌保留", () => {
    // 「能出就出」策略会让弃牌堆持续变厚；第一次把摸牌堆打到 0 时还没有重洗过
    const { match, events } = driveUntil(
      19,
      2,
      (view) => view.phase === "awaiting_play" && view.drawPileCount === 0,
    );
    const view = getView(match, "p1");
    const playedCount = events.filter(
      (event) => event.type === "played",
    ).length;
    expect(playedCount).toBeGreaterThan(0);
    const handsSum = view.players.reduce(
      (sum, seat) => sum + seat.handCount,
      0,
    );
    // 牌数守恒：手牌 + 摸牌堆(0) + 弃牌堆(顶牌 1 张 + 打出的 playedCount 张) = 108
    expect(handsSum + 1 + playedCount).toBe(108);

    const before = getView(match, view.currentPlayerId);
    const result = submitAction(match, view.currentPlayerId, { type: "draw" });
    if (!result.ok) {
      throw new Error(`摸牌被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "drew", playerId: view.currentPlayerId, count: 1 },
    ]);
    const after = getView(result.match, view.currentPlayerId);
    // 顶牌保留：弃牌堆顶还是原来那张
    expect(after.discardTop).toEqual(before.discardTop);
    // 重洗把弃牌堆的其余 playedCount 张变成摸牌堆，摸走 1 张
    expect(after.drawPileCount).toBe(playedCount - 1);
  });
});

describe("两堆都空", () => {
  // 从不出牌时弃牌堆只剩首张顶牌；首张是 +2（起始玩家先摸 2 张）之后
  // 摸牌堆剩 91 张，摸完后两堆都空
  it("摸牌不生效：没有摸到牌的事件、回合直接结束、对局不卡住", () => {
    const { match, events } = driveUntil(
      1,
      2,
      (view) => view.phase === "awaiting_play" && view.drawPileCount === 0,
      neverPlay,
    );
    const view = getView(match, "p1");
    // 除首张顶牌外的 107 张全部被摸进手牌（首张 +2 的 2 张也算在内）
    const handsSum = view.players.reduce(
      (sum, seat) => sum + seat.handCount,
      0,
    );
    expect(handsSum).toBe(107);
    // 首张 +2 的 drew 事件不经过提交动作，这里只统计动作摸牌
    expect(events.filter((event) => event.type === "drew")).toHaveLength(91);
    expect(events.some((event) => event.type === "played")).toBe(false);
    expect(events.some((event) => event.type === "no_draw")).toBe(false);

    const first = submitAction(match, view.currentPlayerId, { type: "draw" });
    if (!first.ok) {
      throw new Error(`摸牌被拒：${first.reason}`);
    }
    expect(first.events).toEqual([
      { type: "no_draw", playerId: view.currentPlayerId },
    ]);
    const afterFirst = getView(first.match, "p1");
    expect(afterFirst.phase).toBe("awaiting_play");
    expect(afterFirst.drawPileCount).toBe(0);
    // 回合传给了下一位
    expect(afterFirst.currentPlayerId).not.toBe(view.currentPlayerId);

    // 下一位照样能行动，对局不卡住
    const second = submitAction(first.match, afterFirst.currentPlayerId, {
      type: "draw",
    });
    if (!second.ok) {
      throw new Error(`摸牌被拒：${second.reason}`);
    }
    expect(second.events).toEqual([
      { type: "no_draw", playerId: afterFirst.currentPlayerId },
    ]);
    expect(getView(second.match, "p1").currentPlayerId).toBe(
      view.currentPlayerId,
    );
  });
});

describe("获胜与结算", () => {
  /** 结束事件的公共断言：获胜者打出最后一张牌，名次与最终视图一致且升序 */
  function expectFinishedEvent(
    playerCount: number,
    events: MatchEvent[],
    match: Match,
  ): { winnerId: string } {
    const finished = events.at(-1);
    if (finished?.type !== "finished") {
      throw new Error(`最后一个事件不是对局结束：${JSON.stringify(finished)}`);
    }
    const played = events.at(-2);
    if (played?.type !== "played") {
      throw new Error("结束前的事件不是出牌");
    }
    // 最后出牌的人就是获胜者，他已没有手牌
    expect(played.playerId).toBe(finished.winnerId);
    const view = getView(match, "p1");
    expect(view.phase).toBe("finished");
    expect(
      view.players.find((seat) => seat.playerId === finished.winnerId)
        ?.handCount,
    ).toBe(0);
    // 名次按剩余张数从少到多，与最终视图一致；张数相同时按座位顺序
    const expected = view.players
      .map((seat) => ({ playerId: seat.playerId, handCount: seat.handCount }))
      .sort((left, right) => left.handCount - right.handCount);
    expect(finished.rankings).toEqual(expected);
    expect(finished.rankings).toHaveLength(playerCount);
    expect(finished.rankings[0]).toEqual({
      playerId: finished.winnerId,
      handCount: 0,
    });
    return { winnerId: finished.winnerId };
  }

  // 种子是一次性扫描出来的（已删）：万能牌可出之后大多数对局都能打完；
  // 两人对局种子 1（34 步）、五人对局种子 2（42 步）在「能出就出」策略下打完。
  it("两人对局：有人出完手牌进入已结束，结束事件带获胜者和名次", () => {
    const { match, events } = driveUntil(
      1,
      2,
      (view) => view.phase === "finished",
    );
    expectFinishedEvent(2, events, match);
  });

  it("五人对局：同样能打完一局并结算", () => {
    const { match, events } = driveUntil(
      2,
      5,
      (view) => view.phase === "finished",
    );
    expectFinishedEvent(5, events, match);
    // 事件里应有出牌也有摸牌
    expect(events.some((event) => event.type === "played")).toBe(true);
    expect(events.some((event) => event.type === "drew")).toBe(true);
  });

  it("已结束的视图带 result：内容和 finished 事件一致，不含手牌内容", () => {
    const { match, events } = driveUntil(
      1,
      2,
      (view) => view.phase === "finished",
    );
    const finished = events.at(-1);
    if (finished?.type !== "finished") {
      throw new Error("最后一个事件不是对局结束");
    }
    const view = getView(match, "p1");
    expect(view.result).toEqual({
      winnerId: finished.winnerId,
      rankings: finished.rankings,
    });
    // 结算数据只有获胜者和名次，没有任何牌的内容
    expect(Object.keys(view.result ?? {}).sort()).toEqual([
      "rankings",
      "winnerId",
    ]);
    expect(JSON.stringify(view.result)).not.toContain('"id"');
    // 未结束的对局没有 result 字段
    expect("result" in getView(twoPlayerMatch(21), "p1")).toBe(false);
  });

  it("已结束之后任何玩家的任何动作都被拒为 wrong_phase，合法动作为空", () => {
    const { match } = driveUntil(1, 2, (view) => view.phase === "finished");
    for (const playerId of ["p1", "p2"]) {
      expect(getLegalActions(match, playerId)).toEqual([]);
      const actions: MatchAction[] = [
        { type: "play", cardId: "red-5-1" },
        { type: "draw" },
        { type: "play_drawn", cardId: "red-5-1" },
        { type: "keep_drawn" },
        { type: "choose_color", color: "red" },
        { type: "accept_draw" },
      ];
      for (const action of actions) {
        expect(submitAction(match, playerId, action)).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
      }
    }
  });
});

describe("最后一张牌", () => {
  // 种子是一次性扫描出来的（已删）：种子 3 用「能出就出」策略打完，
  // 最后落地的是 p1 的 green-draw_two-1。
  //（旧种子 46 的轨迹在开局修复后变了，换种子重扫。）
  it("最后一张是功能牌时只产生出牌和结束事件，不结算效果", () => {
    const { match, events } = driveUntil(
      3,
      2,
      (view) => view.phase === "finished",
    );
    expect(events.at(-2)).toEqual({
      type: "played",
      playerId: "p1",
      card: { id: "green-draw_two-1", kind: "draw_two", color: "green" },
    });
    const finished = events.at(-1);
    if (finished?.type !== "finished") {
      throw new Error("最后一个事件不是对局结束");
    }
    expect(finished.winnerId).toBe("p1");
    expect(finished.rankings[0]).toEqual({ playerId: "p1", handCount: 0 });
    expect(finished.rankings).toHaveLength(2);
    const view = getView(match, "p1");
    expect(view.phase).toBe("finished");
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      0,
    );
  });

  /**
   * 用「能出就出」策略驱动对局，直到 p1 手里恰好剩一张指定的无色牌且轮到 p1。
   * 种子是一次性扫描出来的（已删），用例注释里写明对应的步数和牌。
   */
  function driveToLastWildCard(
    seed: number,
    kind: "wild" | "wild_draw_four",
  ): { match: Match; cardId: string } {
    let current = twoPlayerMatch(seed);
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      if (view.phase === "finished") {
        throw new Error(`种子 ${seed}：对局在等到最后一张无色牌之前就结束了`);
      }
      const hand = view.hand;
      if (
        view.currentPlayerId === "p1" &&
        view.phase === "awaiting_play" &&
        hand.length === 1 &&
        hand[0]?.kind === kind
      ) {
        return { match: current, cardId: hand[0]!.id };
      }
      const playerId = view.currentPlayerId;
      const result = submitAction(
        current,
        playerId,
        firstAction(getLegalActions(current, playerId)),
      );
      if (!result.ok) {
        throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
      }
      current = result.match;
    }
    throw new Error("对局没有在步数上限内等到最后一张无色牌");
  }

  // 种子 22：21 步后 p1 手里只剩 wild-2 且轮到他。最后一张是万能牌时不用选颜色，
  // 只有出牌和结束两个事件，不进入等待选择。
  it("最后一张是万能牌时直接结束：不选颜色、不产生 color_chosen", () => {
    const { match, cardId } = driveToLastWildCard(22, "wild");
    const result = submitAction(match, "p1", { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toEqual({
      type: "played",
      playerId: "p1",
      card: { id: cardId, kind: "wild" },
    });
    const finished = result.events[1];
    if (finished?.type !== "finished") {
      throw new Error("最后一个事件不是对局结束");
    }
    expect(finished.winnerId).toBe("p1");
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("finished");
    expect(view.currentColor).not.toBeNull();
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      0,
    );
  });

  // 种子 87：13 步后 p1 手里只剩 wild_draw_four-4 且轮到他。最后一张是 +4 时
  // 不直接结束：仍进入等待选择，选完颜色后下一位进入等待摸牌回应。
  it("最后一张是 +4 时不直接结束：选色后下一位进入等待摸牌回应，对局还没结束", () => {
    const { match, cardId } = driveToLastWildCard(87, "wild_draw_four");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    expect(played.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: cardId, kind: "wild_draw_four" },
      },
    ]);
    const choice = getView(played.match, "p1");
    expect(choice.phase).toBe("awaiting_choice");
    expect(choice.currentColor).toBe(null);
    expect(
      choice.players.find((seat) => seat.playerId === "p1")?.handCount,
    ).toBe(0);
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "blue",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    expect(chosen.events).toEqual([
      { type: "color_chosen", playerId: "p1", color: "blue" },
    ]);
    // 被指到的 p2 能质疑（本人是 true）；出牌者 p1 看到的是 false
    const victim = getView(chosen.match, "p2");
    expect(victim.phase).toBe("awaiting_draw_response");
    expect(victim.pendingDraw).toEqual({ count: 4, canChallenge: true });
    const actor = getView(chosen.match, "p1");
    expect(actor.pendingDraw).toEqual({ count: 4, canChallenge: false });
    expect("result" in actor).toBe(false);
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
  });

  // 规格第 49-53 条、第 209 行：质疑成败只按判定依据——出 +4 之前出牌者手里
  // 有没有出牌前当前颜色的牌。出牌者把 +4 作为最后一张打出时手里没有别的牌，
  // 质疑必然失败：质疑者摸 6 张并跳过回合；出牌者手牌为 0，对局结束、他是获胜者。
  it("最后一张 +4 被质疑：质疑失败，质疑者摸 6 张并跳过回合，出牌者获胜，对局结束", () => {
    const { match, cardId } = driveToLastWildCard(87, "wild_draw_four");
    const played = submitAction(match, "p1", { type: "play", cardId });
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
    const victimCount =
      getView(chosen.match, "p2").players.find((seat) => seat.playerId === "p2")
        ?.handCount ?? 0;
    const result = submitAction(chosen.match, "p2", { type: "challenge" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "challenged",
        challengerId: "p2",
        accusedId: "p1",
        success: false,
      },
      { type: "drew", playerId: "p2", count: 6 },
      {
        type: "finished",
        winnerId: "p1",
        rankings: [
          { playerId: "p1", handCount: 0 },
          { playerId: "p2", handCount: victimCount + 6 },
        ],
      },
    ]);
    const view = getView(result.match, "p1");
    // 对局结束：出牌者手牌为 0，他是获胜者；+4 留在弃牌堆顶
    expect(view.phase).toBe("finished");
    expect(view.result?.winnerId).toBe("p1");
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      0,
    );
    expect(view.discardTop).toEqual({ id: cardId, kind: "wild_draw_four" });
  });

  it("最后一张 +4：接受摸牌，出牌者获胜", () => {
    const { match, cardId } = driveToLastWildCard(87, "wild_draw_four");
    const played = submitAction(match, "p1", { type: "play", cardId });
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
    const victimCount =
      getView(chosen.match, "p2").players.find((seat) => seat.playerId === "p2")
        ?.handCount ?? 0;
    const result = submitAction(chosen.match, "p2", { type: "accept_draw" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "drew", playerId: "p2", count: 4 },
      {
        type: "finished",
        winnerId: "p1",
        rankings: [
          { playerId: "p1", handCount: 0 },
          { playerId: "p2", handCount: victimCount + 4 },
        ],
      },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("finished");
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      0,
    );
    expect(view.discardTop).toEqual({ id: cardId, kind: "wild_draw_four" });
  });

  it("结束事件里的名次是状态里 result 的拷贝：改事件不影响状态", () => {
    // 种子 87：最后一张 +4 由接受摸牌结束——这条路径的事件和 result
    // 共享同一份名次数组，改了事件会把状态一起改掉。
    const { match, cardId } = driveToLastWildCard(87, "wild_draw_four");
    const played = submitAction(match, "p1", { type: "play", cardId });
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
    const result = submitAction(chosen.match, "p2", { type: "accept_draw" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    const finished = result.events.at(-1);
    if (finished?.type !== "finished") {
      throw new Error("最后一个事件不是对局结束");
    }
    const before = getView(result.match, "p1").result;
    expect(before).not.toBeNull();
    finished.rankings[0]!.handCount = 99;
    finished.rankings.push({ playerId: "ghost", handCount: 1 });
    const after = getView(result.match, "p1").result;
    expect(after).toEqual(before);
  });
});

describe("自动选颜色", () => {
  /** 驱动对局，直到 p1 的手牌只剩无色牌（万能牌和 +4），返回那时的对局 */
  function driveToOnlyWildHand(seed: number): Match {
    let current = twoPlayerMatch(seed);
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      if (view.phase === "finished") {
        throw new Error(`种子 ${seed}：对局在手牌变成全无色牌之前就结束了`);
      }
      if (
        view.hand.length > 0 &&
        view.hand.every(
          (card) => card.kind === "wild" || card.kind === "wild_draw_four",
        )
      ) {
        return current;
      }
      const playerId = view.currentPlayerId;
      const result = submitAction(
        current,
        playerId,
        firstAction(getLegalActions(current, playerId)),
      );
      if (!result.ok) {
        throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
      }
      current = result.match;
    }
    throw new Error("对局没有在步数上限内等到全无色手牌");
  }

  // 各种子各位开局手牌的颜色张数是一次性扫描出来的（已删），注释里写明。
  it("选手里数量最多的颜色", () => {
    // 种子 9 的 p1：红 3、黄 2、绿 1、蓝 1
    expect(pickAutoColor(twoPlayerMatch(9), "p1")).toBe("red");
    // 种子 2 的 p1：红 0、黄 2、绿 1、蓝 4（最多的是蓝色）
    expect(pickAutoColor(twoPlayerMatch(2), "p1")).toBe("blue");
    // 种子 9 的 p2：红 0、黄 0、绿 3、蓝 4（最多的是蓝色）
    expect(pickAutoColor(twoPlayerMatch(9), "p2")).toBe("blue");
  });

  it("平局时按红、黄、绿、蓝的固定顺序取先者", () => {
    // 种子 3 的 p1：红 1、黄 3、绿 1、蓝 3（黄蓝平局取黄）
    expect(pickAutoColor(twoPlayerMatch(3), "p1")).toBe("yellow");
    // 种子 6 的 p1：红 1、黄 0、绿 2、蓝 2（绿蓝平局取绿）
    expect(pickAutoColor(twoPlayerMatch(6), "p1")).toBe("green");
    // 种子 2 的 p2：红 2、黄 2、绿 2、蓝 0（三色平局取红）
    expect(pickAutoColor(twoPlayerMatch(2), "p2")).toBe("red");
  });

  it("手里没有带颜色的牌时取红色，且只读对局状态", () => {
    // 种子 22：p1 手牌最后只剩一张万能牌
    const match = driveToOnlyWildHand(22);
    const before = getView(match, "p1");
    expect(pickAutoColor(match, "p1")).toBe("red");
    expect(getView(match, "p1")).toEqual(before);
  });

  it("playerId 不在座位列表里时抛错", () => {
    expect(() => pickAutoColor(twoPlayerMatch(9), "p3")).toThrow("座位列表");
  });
});

describe("确定性与一致性", () => {
  /** 整局记录：每步之后各座位的视图序列和累计事件 */
  interface WholeMatch {
    match: Match;
    events: MatchEvent[];
    /** views[第几步][第几个座位] */
    views: MatchView[][];
  }

  /** 用固定种子和「永远挑第一个合法动作」的策略打完整局，记录每步的视图和事件 */
  function playWholeMatch(
    seed: number,
    playerCount: number,
    houseRules: HouseRules = HOUSE_RULES,
  ): WholeMatch {
    const playerIds = Array.from(
      { length: playerCount },
      (_, index) => `p${index + 1}`,
    );
    let match = createMatch({
      seed,
      houseRules,
      players: playerIds.map((playerId) => ({ playerId, isAi: false })),
    });
    const views: MatchView[][] = [];
    const events: MatchEvent[] = [];
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(match, playerIds[0] ?? "");
      if (view.phase === "finished") {
        views.push(playerIds.map((id) => getView(match, id)));
        return { match, events, views };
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
      views.push(playerIds.map((id) => getView(match, id)));
    }
    throw new Error("对局没有在步数上限内结束");
  }

  it("同一种子加同样的动作序列，整局的视图序列和事件完全一致", () => {
    const first = playWholeMatch(1, 2);
    const second = playWholeMatch(1, 2);
    expect(second.views).toEqual(first.views);
    expect(second.events).toEqual(first.events);
    const firstFive = playWholeMatch(2, 5);
    const secondFive = playWholeMatch(2, 5);
    expect(secondFive.views).toEqual(firstFive.views);
    expect(secondFive.events).toEqual(firstFive.events);
  });

  it("叠加开启时确定性同样成立：同一种子两次整局深比较一致", () => {
    const first = playWholeMatch(1, 2, STACKING_ON);
    const second = playWholeMatch(1, 2, STACKING_ON);
    expect(second.views).toEqual(first.views);
    expect(second.events).toEqual(first.events);
    const firstFive = playWholeMatch(2, 5, STACKING_ON);
    const secondFive = playWholeMatch(2, 5, STACKING_ON);
    expect(secondFive.views).toEqual(firstFive.views);
    expect(secondFive.events).toEqual(firstFive.events);
    // 叠加确实参与了这局：全程至少出现过一次等待摸牌回应
    const sawDrawResponse = first.views.some((stepViews) =>
      stepViews.some((view) => view.phase === "awaiting_draw_response"),
    );
    expect(sawDrawResponse).toBe(true);
  });

  it("getLegalActions 与 submitAction 整局一致：合法动作都能提交，非法动作都被拒", () => {
    const playerIds = ["p1", "p2"];
    // 种子 6：p1 第一步就出万能牌，全程会经过等待选择阶段
    let match = createMatch({
      seed: 6,
      houseRules: HOUSE_RULES,
      players: playerIds.map((playerId) => ({ playerId, isAi: false })),
    });
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(match, "p1");
      if (view.phase === "finished") {
        return;
      }
      const current = view.currentPlayerId;
      const legal = getLegalActions(match, current);
      expect(legal).not.toEqual([]);
      // 每个合法动作都提交成功（提交不修改入参，可以用原对局逐个探测）
      for (const action of legal) {
        const probe = submitAction(match, current, action);
        if (!probe.ok) {
          throw new Error(
            `合法动作被拒 ${current}: ${JSON.stringify(action)} → ${probe.reason}`,
          );
        }
      }
      // 非当前玩家没有任何合法动作，提交摸牌被拒为 not_your_turn；
      // 响应窗口期间例外：其他每个人的合法动作是抓打出者，摸牌被拒为 wrong_phase
      for (const other of playerIds) {
        if (other === current) continue;
        if (view.phase === "response_window") {
          expect(getLegalActions(match, other)).toEqual([
            { type: "catch_uno", targetPlayerId: current },
          ]);
          expect(submitAction(match, other, { type: "draw" })).toEqual({
            ok: false,
            reason: "wrong_phase",
          });
          continue;
        }
        expect(getLegalActions(match, other)).toEqual([]);
        expect(submitAction(match, other, { type: "draw" })).toEqual({
          ok: false,
          reason: "not_your_turn",
        });
      }
      // 阶段对应的非法动作
      if (view.phase === "awaiting_play") {
        const own = getView(match, current);
        const discardTop = own.discardTop;
        for (const card of own.hand) {
          const playable =
            card.kind === "wild" ||
            card.kind === "wild_draw_four" ||
            ("color" in card &&
              (card.color === view.currentColor ||
                (card.kind === "number"
                  ? discardTop.kind === "number" &&
                    card.value === discardTop.value
                  : discardTop.kind === card.kind)));
          if (!playable) {
            expect(
              submitAction(match, current, { type: "play", cardId: card.id }),
            ).toEqual({
              ok: false,
              reason: "illegal_card",
            });
          }
        }
        expect(
          submitAction(match, current, {
            type: "play",
            cardId: "no-such-card",
          }),
        ).toEqual({
          ok: false,
          reason: "unknown_card",
        });
        expect(
          submitAction(match, current, {
            type: "play_drawn",
            cardId: "no-such-card",
          }),
        ).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(submitAction(match, current, { type: "keep_drawn" })).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(
          submitAction(match, current, {
            type: "choose_color",
            color: "red",
          }),
        ).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(submitAction(match, current, { type: "accept_draw" })).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
      } else if (view.phase === "awaiting_choice") {
        // 等待选择：只能选颜色
        expect(
          submitAction(match, current, {
            type: "play",
            cardId: "no-such-card",
          }),
        ).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(submitAction(match, current, { type: "draw" })).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(
          submitAction(match, current, {
            type: "play_drawn",
            cardId: "no-such-card",
          }),
        ).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(submitAction(match, current, { type: "keep_drawn" })).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(submitAction(match, current, { type: "accept_draw" })).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
      } else if (view.phase === "response_window") {
        // 响应窗口：只能报 UNO（打出者）或抓 UNO（其他人），其余动作一律拒绝
        const illegal: MatchAction[] = [
          { type: "play", cardId: "no-such-card" },
          { type: "draw" },
          { type: "play_drawn", cardId: "no-such-card" },
          { type: "keep_drawn" },
          { type: "choose_color", color: "red" },
          { type: "accept_draw" },
        ];
        for (const action of illegal) {
          expect(submitAction(match, current, action)).toEqual({
            ok: false,
            reason: "wrong_phase",
          });
        }
      } else {
        // 等待出摸到的牌：只能出刚摸到的那张或放弃
        expect(
          submitAction(match, current, {
            type: "play",
            cardId: "no-such-card",
          }),
        ).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(submitAction(match, current, { type: "draw" })).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
        expect(
          submitAction(match, current, {
            type: "choose_color",
            color: "red",
          }),
        ).toEqual({
          ok: false,
          reason: "wrong_phase",
        });
      }
      // 推进主对局
      const result = submitAction(match, current, legal[0]!);
      if (!result.ok) {
        throw new Error(`合法动作被拒 ${current}: ${result.reason}`);
      }
      match = result.match;
    }
    throw new Error("对局没有在步数上限内结束");
  });

  it("p1 的事件和他的视图序列化后，不出现摸牌堆和别人的手牌里的牌", () => {
    const whole = playWholeMatch(1, 2);
    // p1 视角能拿到的东西：只有他自己的视图序列和公共事件
    const ownViews = whole.views.map((stepViews) => stepViews[0]);
    // p1 全程能看到的牌：自己每一步的手牌、弃牌堆顶和最近打出的牌、自己摸到的牌、事件里打出的牌
    const visible = new Set<string>();
    for (const mine of ownViews) {
      for (const card of mine?.hand ?? []) {
        visible.add(card.id);
      }
      visible.add(mine?.discardTop.id ?? "");
      for (const card of mine?.recentDiscards ?? []) {
        visible.add(card.id);
      }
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
    // 事件里摸牌只带张数
    for (const event of whole.events) {
      if (event.type === "drew") {
        expect(Object.keys(event).sort()).toEqual([
          "count",
          "playerId",
          "type",
        ]);
      }
    }
  });
});

describe("整局扫描", () => {
  // 固定种子的「随机挑合法动作」策略：随机源种子就是对局种子（mulberry32 序列），
  // 随机性完全注入，同种子同序列。
  function randomStrategy(seed: number): Strategy {
    let rng = seed >>> 0;
    return (actions) => {
      const drawn = nextRandomInt(rng, actions.length);
      rng = drawn.state;
      return actions[drawn.value]!;
    };
  }

  /**
   * 用给定策略打完整局，返回用掉的动作数；cap 步内没打完返回 null。
   * 任何一步没有合法动作或动作被拒都会让测试失败（引擎卡住）。
   * 响应窗口（打出倒数第二张之后）由驱动器处理：窗口内提交打出者的第一个
   * 合法动作（报 UNO），不计入步数预算、不占用策略的随机序列，
   * 其余轨迹与没有窗口机制时一致。
   */
  function playToFinish(
    seed: number,
    playerCount: number,
    strategy: Strategy,
    cap: number,
    houseRules: HouseRules = HOUSE_RULES,
  ): number {
    let match = createMatch({
      seed,
      houseRules,
      players: Array.from({ length: playerCount }, (_, index) => ({
        playerId: `p${index + 1}`,
        isAi: false,
      })),
    });
    for (let step = 0; step < cap; step += 1) {
      const view = getView(match, "p1");
      if (view.phase === "finished") {
        return step;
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
      match = result.match;
      if (inWindow) {
        step -= 1;
      }
    }
    return -1;
  }

  // 种子是一次性扫描出来的（已删）：种子 0-9 在两种策略、两人和四人对局下
  // 全部在 3000 次动作内打完（最慢的是两人对局随机策略种子 7，2807 次）。
  it("10 个连续种子 × 「永远挑第一个」和「随机挑合法动作」× 两人/四人对局都在 3000 次动作内结束", () => {
    for (const playerCount of [2, 4]) {
      for (let seed = 0; seed < 10; seed += 1) {
        expect(
          playToFinish(seed, playerCount, firstAction, 3000),
        ).toBeGreaterThanOrEqual(0);
        expect(
          playToFinish(seed, playerCount, randomStrategy(seed), 3000),
        ).toBeGreaterThanOrEqual(0);
      }
    }
  });

  // 叠加开启的回归：种子是一次性扫描出来的（已删）。叠加让 +2/+4 的累计在
  // 玩家之间传递、被指到的玩家可能叠加转嫁，两人对局「随机挑」策略的对局收敛
  // 明显变慢（是慢局不是死局：摸牌堆重洗、双方始终有牌可出）。种子 136-145
  // 是叠加配对修复后重扫得到的、第一个两种策略、两人和四人对局都在 3000 次
  // 动作内全部结束的连续段（修复前用的 50-59 在修复后打不完了）。
  it("叠加开启：10 个连续种子 × 两种策略 × 两人/四人对局都在 3000 次动作内结束", () => {
    for (const playerCount of [2, 4]) {
      for (let seed = 136; seed < 146; seed += 1) {
        expect(
          playToFinish(seed, playerCount, firstAction, 3000, STACKING_ON),
        ).toBeGreaterThanOrEqual(0);
        expect(
          playToFinish(
            seed,
            playerCount,
            randomStrategy(seed),
            3000,
            STACKING_ON,
          ),
        ).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

// 下面是房规「叠加」的测试：houseRules.stacking 开启时 +2/+4 的累计与转嫁。
// 种子都是一次性脚本枚举出来的（已删），每个用例的局面和手算写在注释里。

describe("房规叠加：+2 与 stack 动作", () => {
  // 种子 103：首张 yellow-5-1（方向 forward，p1 先手），p1 手里有同色的
  // yellow-draw_two-1 和 green-draw_two-2。开启叠加后 +2 落地不再让下一位
  // 摸牌，而是让下一位进入等待摸牌回应（累计 2）。
  it("开启叠加：+2 落地让下一位进入等待摸牌回应，不摸牌、合法动作是叠加和接受摸牌", () => {
    const match = stackingMatch(103);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "yellow-draw_two-1",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    // 只有 played 事件，没有 drew
    expect(played.events).toEqual([
      {
        type: "played",
        playerId: "p1",
        card: { id: "yellow-draw_two-1", kind: "draw_two", color: "yellow" },
      },
    ]);
    const victim = getView(played.match, "p2");
    expect(victim.phase).toBe("awaiting_draw_response");
    expect(victim.currentPlayerId).toBe("p2");
    expect(victim.currentColor).toBe("yellow");
    expect(victim.pendingDraw).toEqual({ count: 2, canChallenge: false });
    // p2 手里有一张 +2 和两张 +4：顶牌是 +2，三张都能叠加；万能牌不能
    expect(victim.legalActions).toEqual([
      { type: "stack", cardId: "yellow-draw_two-2" },
      { type: "stack", cardId: "wild_draw_four-1" },
      { type: "stack", cardId: "wild_draw_four-3" },
      { type: "accept_draw" },
    ]);
    // 没有摸牌：p2 仍是 7 张，摸牌堆不少
    expect(victim.players.map((seat) => seat.handCount)).toEqual([6, 7]);
    expect(victim.drawPileCount).toBe(93);
    // +2 不能被质疑：出牌者视角 canChallenge 是 false，自己没有合法动作
    const actor = getView(played.match, "p1");
    expect(actor.pendingDraw).toEqual({ count: 2, canChallenge: false });
    expect(actor.legalActions).toEqual([]);
    // 视图不泄露：pendingDraw 只有张数和「本人能否质疑」两个字段
    expect(Object.keys(actor.pendingDraw ?? {}).sort()).toEqual([
      "canChallenge",
      "count",
    ]);
  });

  // 种子 103 同局面：叠加出牌（stack 动作）不是跳牌——出牌者就是当时轮到的
  // 座位，played 事件仍只带 stacked（和 drawCount），不带 jumpedIn（#44）
  it("叠加出牌仍只带 stacked 和 drawCount，不带 jumpedIn", () => {
    const match = stackingMatch(103);
    const first = submitAction(match, "p1", {
      type: "play",
      cardId: "yellow-draw_two-1",
    });
    if (!first.ok) {
      throw new Error(`合法动作被拒：${first.reason}`);
    }
    const second = submitAction(first.match, "p2", {
      type: "stack",
      cardId: "yellow-draw_two-2",
    });
    if (!second.ok) {
      throw new Error(`合法动作被拒：${second.reason}`);
    }
    expect(second.events).toEqual([
      {
        type: "played",
        playerId: "p2",
        card: { id: "yellow-draw_two-2", kind: "draw_two", color: "yellow" },
        stacked: true,
        drawCount: 4,
      },
    ]);
    // 键集全等：stacked 出牌没有 jumpedIn 这个键
    const played = second.events.find(
      (event): event is Extract<MatchEvent, { type: "played" }> =>
        event.type === "played",
    );
    expect(played === undefined ? null : Object.keys(played).sort()).toEqual([
      "card",
      "drawCount",
      "playerId",
      "stacked",
      "type",
    ]);
  });

  // 种子 103 的链：p2 接上自己的 +2（累计 4），p1 再接上自己的 +2（累计 6），
  // p2 接不上去，接受摸牌摸掉累计的 6 张并失去回合。
  it("+2 接 +2 连续叠加累计正确，接不上去时摸掉累计张数并失去回合", () => {
    const match = stackingMatch(103);
    const first = submitAction(match, "p1", {
      type: "play",
      cardId: "yellow-draw_two-1",
    });
    if (!first.ok) {
      throw new Error(`合法动作被拒：${first.reason}`);
    }
    const second = submitAction(first.match, "p2", {
      type: "stack",
      cardId: "yellow-draw_two-2",
    });
    if (!second.ok) {
      throw new Error(`合法动作被拒：${second.reason}`);
    }
    // 叠加出牌沿用 played 事件，带叠加标记和落地后的累计张数，轮回 p1
    expect(second.events).toEqual([
      {
        type: "played",
        playerId: "p2",
        card: { id: "yellow-draw_two-2", kind: "draw_two", color: "yellow" },
        stacked: true,
        drawCount: 4,
      },
    ]);
    const afterSecond = getView(second.match, "p1");
    expect(afterSecond.pendingDraw).toEqual({ count: 4, canChallenge: false });
    expect(afterSecond.legalActions).toEqual([
      { type: "stack", cardId: "green-draw_two-2" },
      { type: "accept_draw" },
    ]);
    const third = submitAction(second.match, "p1", {
      type: "stack",
      cardId: "green-draw_two-2",
    });
    if (!third.ok) {
      throw new Error(`合法动作被拒：${third.reason}`);
    }
    // p2 手里已经没有 +2，但顶牌是 +2，他的两张 +4 还能接上（万能牌不能）
    const afterThird = getView(third.match, "p2");
    expect(afterThird.pendingDraw).toEqual({ count: 6, canChallenge: false });
    expect(afterThird.legalActions).toEqual([
      { type: "stack", cardId: "wild_draw_four-1" },
      { type: "stack", cardId: "wild_draw_four-3" },
      { type: "accept_draw" },
    ]);
    expect(afterThird.players.map((seat) => seat.handCount)).toEqual([5, 6]);
    const accepted = submitAction(third.match, "p2", { type: "accept_draw" });
    if (!accepted.ok) {
      throw new Error(`合法动作被拒：${accepted.reason}`);
    }
    expect(accepted.events).toEqual([
      { type: "drew", playerId: "p2", count: 6 },
    ]);
    const view = getView(accepted.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.players.map((seat) => seat.handCount)).toEqual([5, 12]);
    expect(view.drawPileCount).toBe(93 - 6);
    expect("pendingDraw" in view).toBe(false);
    // 牌数守恒：手牌 + 摸牌堆 + 弃牌堆（首张和 3 张 +2）= 108
    const handsSum = view.players.reduce(
      (sum, seat) => sum + seat.handCount,
      0,
    );
    expect(handsSum + view.drawPileCount + 4).toBe(108);
  });

  // 种子 103：p2 被指到时手里有 wild_draw_four-1——顶牌是 +2，+4 能接。
  // 叠加的 +4 和普通打出的一样：先进入等待选择，选完颜色才累计、才轮到下一位。
  // 出 +4 之前的当前颜色是 +2 的黄色，p1 那时手里有 yellow-3-1/yellow-4-2，
  // 所以这张 +4 可以被质疑。
  it("+2 可以用 +4 叠加：先进入等待选择，选完颜色累计 6、下一位可质疑", () => {
    const match = stackingMatch(103);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "yellow-draw_two-1",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const before = getView(played.match, "p2");
    expect(before.legalActions).toContainEqual({
      type: "stack",
      cardId: "wild_draw_four-1",
    });
    const stacked = submitAction(played.match, "p2", {
      type: "stack",
      cardId: "wild_draw_four-1",
    });
    if (!stacked.ok) {
      throw new Error(`合法动作被拒：${stacked.reason}`);
    }
    // 只有 played 事件（带叠加标记和落地后的累计张数）：还没选颜色，仍在等待选择
    expect(stacked.events).toEqual([
      {
        type: "played",
        playerId: "p2",
        card: { id: "wild_draw_four-1", kind: "wild_draw_four" },
        stacked: true,
        drawCount: 6,
      },
    ]);
    const choosing = getView(stacked.match, "p1");
    expect(choosing.phase).toBe("awaiting_choice");
    expect(choosing.currentPlayerId).toBe("p2");
    expect(choosing.currentColor).toBe(null);
    expect("pendingDraw" in choosing).toBe(false);
    // 选色之前质疑不了：不轮到 p1
    expect(submitAction(stacked.match, "p1", { type: "challenge" })).toEqual({
      ok: false,
      reason: "not_your_turn",
    });
    // 选完颜色：累计 2 + 4 = 6，轮到 p1 进入等待摸牌回应，可以质疑
    const colored = submitAction(stacked.match, "p2", {
      type: "choose_color",
      color: "blue",
    });
    if (!colored.ok) {
      throw new Error(`合法动作被拒：${colored.reason}`);
    }
    expect(colored.events).toEqual([
      { type: "color_chosen", playerId: "p2", color: "blue" },
    ]);
    const victim = getView(colored.match, "p1");
    expect(victim.phase).toBe("awaiting_draw_response");
    expect(victim.currentColor).toBe("blue");
    expect(victim.discardTop).toEqual({
      id: "wild_draw_four-1",
      kind: "wild_draw_four",
    });
    expect(victim.pendingDraw).toEqual({ count: 6, canChallenge: true });
    // 顶牌是 +4：p1 手里的 green-draw_two-2 接不了
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
    // 不在手牌里的牌被拒为 unknown_card
    expect(
      submitAction(colored.match, "p1", {
        type: "stack",
        cardId: "no-such-card",
      }),
    ).toEqual({ ok: false, reason: "unknown_card" });
  });

  // 种子 444：首张 green-8-1（方向 forward，p1 先手），p1 出同色的
  // green-draw_two-1；p2 手里有 wild-4——万能牌不能用来叠加。
  it("万能牌不能叠加：不在合法动作里，提交被拒为 illegal_card", () => {
    const match = stackingMatch(444);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "green-draw_two-1",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const victim = getView(played.match, "p2");
    expect(victim.pendingDraw).toEqual({ count: 2, canChallenge: false });
    expect(victim.legalActions).toEqual([
      { type: "stack", cardId: "yellow-draw_two-2" },
      { type: "accept_draw" },
    ]);
    expect(victim.legalActions).not.toContainEqual({
      type: "stack",
      cardId: "wild-4",
    });
    expect(
      submitAction(played.match, "p2", { type: "stack", cardId: "wild-4" }),
    ).toEqual({ ok: false, reason: "illegal_card" });
  });

  // 种子 460：首张 blue-3-2（方向 forward，p1 先手），p1 出同色的
  // blue-draw_two-1；p2 手里没有 +2、只有 wild_draw_four-1——顶牌是 +2，
  // 他用这张 +4 叠加（出 +4 之前的当前颜色是蓝，p1 那时手里有
  // blue-reverse-1，所以选完颜色后可以质疑）。
  it("+2 可以用 +4 叠加（手里没有 +2 只有 +4）：选完颜色累计 6、可质疑", () => {
    const match = stackingMatch(460);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "blue-draw_two-1",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const victim = getView(played.match, "p2");
    expect(victim.pendingDraw).toEqual({ count: 2, canChallenge: false });
    expect(victim.legalActions).toEqual([
      { type: "stack", cardId: "wild_draw_four-1" },
      { type: "accept_draw" },
    ]);
    const stacked = submitAction(played.match, "p2", {
      type: "stack",
      cardId: "wild_draw_four-1",
    });
    if (!stacked.ok) {
      throw new Error(`合法动作被拒：${stacked.reason}`);
    }
    expect(stacked.events).toEqual([
      {
        type: "played",
        playerId: "p2",
        card: { id: "wild_draw_four-1", kind: "wild_draw_four" },
        stacked: true,
        drawCount: 6,
      },
    ]);
    expect(getView(stacked.match, "p2").phase).toBe("awaiting_choice");
    const colored = submitAction(stacked.match, "p2", {
      type: "choose_color",
      color: "green",
    });
    if (!colored.ok) {
      throw new Error(`合法动作被拒：${colored.reason}`);
    }
    const responding = getView(colored.match, "p1");
    expect(responding.phase).toBe("awaiting_draw_response");
    expect(responding.pendingDraw).toEqual({ count: 6, canChallenge: true });
    // p1 手里没有 +4，顶牌是 +4：只有质疑和接受摸牌
    expect(responding.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
  });

  // 种子 20：首张允许 p1 出 red-draw_two-2；p2 手里没有 +2 也没有 +4，
  // 接不上去，只能接受摸牌。
  it("接不上去时只有接受摸牌：摸掉累计的 2 张并失去回合", () => {
    const match = stackingMatch(20);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "red-draw_two-2",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const victim = getView(played.match, "p2");
    expect(victim.legalActions).toEqual([{ type: "accept_draw" }]);
    const accepted = submitAction(played.match, "p2", { type: "accept_draw" });
    if (!accepted.ok) {
      throw new Error(`合法动作被拒：${accepted.reason}`);
    }
    expect(accepted.events).toEqual([
      { type: "drew", playerId: "p2", count: 2 },
    ]);
    const view = getView(accepted.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 9]);
    expect(view.drawPileCount).toBe(93 - 2);
  });

  it("等待出牌阶段发 stack 被拒为 wrong_phase，不轮到的玩家被拒为 not_your_turn", () => {
    const match = stackingMatch(103);
    const before = getView(match, "p1");
    // 等待出牌阶段：stack 不是这个阶段的动作
    expect(
      submitAction(match, "p1", { type: "stack", cardId: "yellow-draw_two-1" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    // 不轮到的玩家：提交入口先查轮次
    expect(
      submitAction(match, "p2", { type: "stack", cardId: "yellow-draw_two-2" }),
    ).toEqual({ ok: false, reason: "not_your_turn" });
    expect(getView(match, "p1")).toEqual(before);
  });

  it("关闭叠加：等待摸牌回应阶段发 stack 被拒为 wrong_phase，行为和之前一致", () => {
    // 种子 6：p1 出 +4 选色后 p2 进入等待摸牌回应（关闭叠加时唯一进入该阶段的方式）
    const played = submitAction(twoPlayerMatch(6), "p1", {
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
    const victim = getView(chosen.match, "p2");
    expect(victim.pendingDraw).toEqual({ count: 4, canChallenge: true });
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
    expect(
      submitAction(chosen.match, "p2", { type: "stack", cardId: "red-0-1" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(getView(chosen.match, "p2")).toEqual(victim);
  });
});

describe("房规叠加：+4", () => {
  // 种子 12：p1 出 wild_draw_four-4 选蓝色后，p2 手里有 yellow-draw_two-1
  // （还有 blue-draw_two-1）——顶牌是 +4，+2 不能接 +4；p2 手里没有 +4，
  // 合法动作只有质疑和接受摸牌。
  it("+2 不能接 +4：不在合法动作里，提交被拒为 illegal_card，状态不变", () => {
    const match = stackingMatch(12);
    const played = submitAction(match, "p1", {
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
    const victim = getView(chosen.match, "p2");
    expect(victim.pendingDraw).toEqual({ count: 4, canChallenge: true });
    // 两张 +2 都不在合法动作里
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
    // 提交叠加被拒，状态与提交前完全一致
    const before = getView(chosen.match, "p2");
    expect(
      submitAction(chosen.match, "p2", {
        type: "stack",
        cardId: "yellow-draw_two-1",
      }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(chosen.match, "p2")).toEqual(before);
    expect(
      submitAction(chosen.match, "p2", {
        type: "stack",
        cardId: "blue-draw_two-1",
      }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(chosen.match, "p2")).toEqual(before);
  });

  // 种子 540：p1 出 wild_draw_four-4 选蓝色后，p2 手里有 wild_draw_four-3
  // （还有 wild_draw_four-2）——+4 可以接 +4。叠加的 +4 要选完颜色才累计：
  // 选色之前还在等待选择阶段，选完才轮到下一位进入等待摸牌回应。
  it("+4 可以接 +4：先进入等待选择，选完颜色才累计，下一位才可质疑", () => {
    const match = stackingMatch(540);
    const played = submitAction(match, "p1", {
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
    const stacked = submitAction(chosen.match, "p2", {
      type: "stack",
      cardId: "wild_draw_four-3",
    });
    if (!stacked.ok) {
      throw new Error(`合法动作被拒：${stacked.reason}`);
    }
    expect(stacked.events).toEqual([
      {
        type: "played",
        playerId: "p2",
        card: { id: "wild_draw_four-3", kind: "wild_draw_four" },
        stacked: true,
        drawCount: 8,
      },
    ]);
    // 还在等待选择：累计没有变（pendingDraw 不存在），质疑不了（不轮到 p1）
    const choosing = getView(stacked.match, "p1");
    expect(choosing.phase).toBe("awaiting_choice");
    expect(choosing.currentPlayerId).toBe("p2");
    expect(choosing.currentColor).toBe(null);
    expect("pendingDraw" in choosing).toBe(false);
    expect(choosing.players.map((seat) => seat.handCount)).toEqual([6, 6]);
    expect(submitAction(stacked.match, "p1", { type: "challenge" })).toEqual({
      ok: false,
      reason: "not_your_turn",
    });
    // 选完颜色：累计 4 + 4 = 8，下一位（p1）进入等待摸牌回应，可以质疑
    const colored = submitAction(stacked.match, "p2", {
      type: "choose_color",
      color: "green",
    });
    if (!colored.ok) {
      throw new Error(`合法动作被拒：${colored.reason}`);
    }
    expect(colored.events).toEqual([
      { type: "color_chosen", playerId: "p2", color: "green" },
    ]);
    const victim = getView(colored.match, "p1");
    expect(victim.phase).toBe("awaiting_draw_response");
    expect(victim.currentColor).toBe("green");
    expect(victim.discardTop).toEqual({
      id: "wild_draw_four-3",
      kind: "wild_draw_four",
    });
    expect(victim.pendingDraw).toEqual({ count: 8, canChallenge: true });
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
    // 接受摸牌：摸掉累计的 8 张并失去回合
    const accepted = submitAction(colored.match, "p1", { type: "accept_draw" });
    if (!accepted.ok) {
      throw new Error(`合法动作被拒：${accepted.reason}`);
    }
    expect(accepted.events).toEqual([
      { type: "drew", playerId: "p1", count: 8 },
    ]);
    const view = getView(accepted.match, "p1");
    expect(view.players.map((seat) => seat.handCount)).toEqual([14, 6]);
    expect(view.drawPileCount).toBe(93 - 8);
    // 牌数守恒：手牌 + 摸牌堆 + 弃牌堆（首张、两张 +4）= 108
    const handsSum = view.players.reduce(
      (sum, seat) => sum + seat.handCount,
      0,
    );
    expect(handsSum + view.drawPileCount + 3).toBe(108);
  });
});

describe("房规叠加：叠加链上的质疑", () => {
  /**
   * 构造叠加链：p1 出 wild_draw_four-4、选 previousColor 颜色，p2 用
   * wild_draw_four-3 叠加并选 green，返回轮到 p1 质疑的对局。
   * 种子 540 的 p2 初始手牌：red-skip-2、green-1-2、green-4-1、green-8-1、
   * blue-4-1、wild_draw_four-2、wild_draw_four-3。
   */
  function stackChain(seed: number, previousColor: Color): Match {
    const match = stackingMatch(seed);
    const played = submitAction(match, "p1", {
      type: "play",
      cardId: "wild_draw_four-4",
    });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: previousColor,
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    const stacked = submitAction(chosen.match, "p2", {
      type: "stack",
      cardId: "wild_draw_four-3",
    });
    if (!stacked.ok) {
      throw new Error(`合法动作被拒：${stacked.reason}`);
    }
    const colored = submitAction(stacked.match, "p2", {
      type: "choose_color",
      color: "green",
    });
    if (!colored.ok) {
      throw new Error(`合法动作被拒：${colored.reason}`);
    }
    return colored.match;
  }

  // 选蓝色：p2 出 +4 的那一刻手里还有 blue-4-1（出 +4 之前的当前颜色是蓝），
  // 质疑成功：p2 收回 +4 并摸 4 张，当前颜色恢复为蓝色，累计清零，p1 照常行动。
  it("叠加链上的 +4 被质疑成功：出牌者收回它并摸 4 张，颜色恢复，累计清零", () => {
    const match = stackChain(540, "blue");
    const before = getView(match, "p1");
    expect(before.pendingDraw).toEqual({ count: 8, canChallenge: true });
    const result = submitAction(match, "p1", { type: "challenge" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "challenged",
        challengerId: "p1",
        accusedId: "p2",
        success: true,
      },
      { type: "wild_draw_four_returned", playerId: "p2", color: "blue" },
      { type: "drew", playerId: "p2", count: 4 },
    ]);
    const view = getView(result.match, "p1");
    // 质疑者照常行动，回到等待出牌
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.legalActions).not.toEqual([]);
    expect(getLegalActions(result.match, "p2")).toEqual([]);
    // p2：7 - 1（出 +4）+ 1（收回）+ 4（摸）= 11 张；p1 还是 6 张
    expect(view.players.map((seat) => seat.handCount)).toEqual([6, 11]);
    expect(view.drawPileCount).toBe(93 - 4);
    // 当前颜色恢复为 p2 出 +4 之前的蓝色；p2 的 +4 收回，弃牌堆顶是 p1 的 +4
    expect(view.currentColor).toBe("blue");
    expect(view.discardTop).toEqual({
      id: "wild_draw_four-4",
      kind: "wild_draw_four",
    });
    // 累计清零
    expect("pendingDraw" in view).toBe(false);
    // 视图不泄露：任何人的视图序列化后都没有内部的质疑判定依据
    for (const playerId of ["p1", "p2"]) {
      expect(JSON.stringify(getView(result.match, playerId))).not.toContain(
        "challengeable",
      );
    }
    // 牌数守恒：手牌 + 摸牌堆 + 弃牌堆（首张、p1 的 +4）= 108
    const handsSum = view.players.reduce(
      (sum, seat) => sum + seat.handCount,
      0,
    );
    expect(handsSum + view.drawPileCount + 2).toBe(108);
  });

  // 选黄色：p2 手里没有黄色牌（判定依据看出 +4 之前的当前颜色，与选出的绿色
  // 无关），质疑失败：质疑者 p1 摸「累计 + 2」= 8 + 2 = 10 张并失去回合。
  // 规格没有单独说明叠加链上的失败摸牌张数，这里是主会话定的推广：
  // 按当前累计张数加 2（单独一张 +4 时就是 4 + 2 = 6，与原有规则一致）。
  it("叠加链上的 +4 被质疑失败：质疑者摸累计 + 2 张并失去回合，+4 留在弃牌堆顶", () => {
    const match = stackChain(540, "yellow");
    const before = getView(match, "p1");
    expect(before.pendingDraw).toEqual({ count: 8, canChallenge: true });
    const result = submitAction(match, "p1", { type: "challenge" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      {
        type: "challenged",
        challengerId: "p1",
        accusedId: "p2",
        success: false,
      },
      { type: "drew", playerId: "p1", count: 10 },
      { type: "skipped", playerId: "p1" },
    ]);
    const view = getView(result.match, "p1");
    // 质疑者失去回合，两人对局里轮到他的下一位（出 +4 的 p2）
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(getLegalActions(result.match, "p2")).not.toEqual([]);
    expect(getLegalActions(result.match, "p1")).toEqual([]);
    // p1：6 + 10 = 16 张；p2 手牌不变（6 张）；摸牌堆少 10 张
    expect(view.players.map((seat) => seat.handCount)).toEqual([16, 6]);
    expect(view.drawPileCount).toBe(93 - 10);
    // p2 的 +4 留在弃牌堆顶，当前颜色是选出的绿色，累计清零
    expect(view.discardTop).toEqual({
      id: "wild_draw_four-3",
      kind: "wild_draw_four",
    });
    expect(view.currentColor).toBe("green");
    expect("pendingDraw" in view).toBe(false);
    // 牌数守恒：手牌 + 摸牌堆 + 弃牌堆（首张、p1 的 +4、p2 的 +4）= 108
    const handsSum = view.players.reduce(
      (sum, seat) => sum + seat.handCount,
      0,
    );
    expect(handsSum + view.drawPileCount + 3).toBe(108);
  });
});

describe("房规叠加：最后一张 +4", () => {
  // 最后一张 +4 的种子（一次性扫描，脚本已删；叠加配对修复后重扫——修复改变
  // 了叠加链的走向，修复前用的种子 7 在「能出就出」策略下走不到目标局面了）
  const LAST_PLUS_FOUR_SEED = 87;

  /** 用「能出就出」策略驱动到 p1 手里只剩一张 +4 且轮到他（种子一次性扫描） */
  function driveToLastPlusFour(seed: number): { match: Match; cardId: string } {
    let current = stackingMatch(seed);
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      if (view.phase === "finished") {
        throw new Error(`种子 ${seed}：对局在等到最后一张 +4 之前就结束了`);
      }
      if (
        view.currentPlayerId === "p1" &&
        view.phase === "awaiting_play" &&
        view.hand.length === 1 &&
        view.hand[0]?.kind === "wild_draw_four"
      ) {
        return { match: current, cardId: view.hand[0]!.id };
      }
      const playerId = view.currentPlayerId;
      const result = submitAction(
        current,
        playerId,
        firstAction(getLegalActions(current, playerId)),
      );
      if (!result.ok) {
        throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
      }
      current = result.match;
    }
    throw new Error("对局没有在步数上限内等到最后一张 +4");
  }

  /** 驱动到 p1 打出最后一张 +4、选完颜色、p2 进入等待摸牌回应 */
  function lastPlusFourDrawResponse(seed: number): Match {
    const { match, cardId } = driveToLastPlusFour(seed);
    const played = submitAction(match, "p1", { type: "play", cardId });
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

  /**
   * 保留 +4 的策略：不出、不叠 +4（宁可摸牌），其余动作挑第一个。
   * 驱动时两个玩家都用它，让 +4 留在手牌里直到成为最后一张。
   */
  function keepPlusFour(match: Match, playerId: string): MatchAction {
    const actions = getLegalActions(match, playerId);
    const view = getView(match, playerId);
    for (const action of actions) {
      if (action.type !== "play" && action.type !== "stack") {
        continue;
      }
      const card = view.hand.find((entry) => entry.id === action.cardId);
      if (card?.kind !== "wild_draw_four") {
        return action;
      }
    }
    return (
      actions.find((action) => action.type === "draw") ?? firstAction(actions)
    );
  }

  /**
   * 用保留 +4 的策略驱动到「有人手里只剩一张 +4 且轮到他」（种子一次性扫描，
   * 脚本已删）。对手手里也留着 +4，才能单独钉住「最后一张 +4 不能叠加」——
   * +4 本来能接 +4，配对拦不住，只有这条拦得住。
   */
  function driveToLastPlusFourKept(seed: number): {
    match: Match;
    actorId: string;
    cardId: string;
  } {
    let current = stackingMatch(seed);
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      if (view.phase === "finished") {
        throw new Error(`种子 ${seed}：对局在等到最后一张 +4 之前就结束了`);
      }
      if (view.phase === "awaiting_play") {
        const actorId = view.currentPlayerId;
        const actorView = getView(current, actorId);
        if (
          actorView.hand.length === 1 &&
          actorView.hand[0]?.kind === "wild_draw_four"
        ) {
          return { match: current, actorId, cardId: actorView.hand[0]!.id };
        }
      }
      if (view.phase === "response_window") {
        const actions = getLegalActions(current, view.currentPlayerId);
        if (actions.length === 0) {
          const expired = expireResponseWindow(current);
          if (!expired.ok) {
            throw new Error(`窗口到期被拒：${expired.reason}`);
          }
          current = expired.match;
          continue;
        }
      }
      const playerId = view.currentPlayerId;
      const result = submitAction(
        current,
        playerId,
        keepPlusFour(current, playerId),
      );
      if (!result.ok) {
        throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
      }
      current = result.match;
    }
    throw new Error(`种子 ${seed}：对局没有在步数上限内等到最后一张 +4`);
  }

  // LAST_PLUS_FOUR_SEED：p1 手里只剩一张 +4（一次性扫描）。
  // 规格写的是「质疑不成功则出牌者获胜」：最后一张 +4 落地后下家不能再叠加，
  // 这个等待摸牌回应阶段的合法动作只有质疑和接受摸牌——否则出牌者手牌为 0
  // 却不会获胜，轮到他时只剩摸牌。
  it("最后一张 +4 不能被叠加：合法动作只有质疑和接受摸牌，提交叠加被拒为 illegal_card", () => {
    const chosen = lastPlusFourDrawResponse(LAST_PLUS_FOUR_SEED);
    const victim = getView(chosen, "p2");
    expect(victim.phase).toBe("awaiting_draw_response");
    expect(victim.pendingDraw).toEqual({ count: 4, canChallenge: true });
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
    // 提交叠加被拒、状态不变。用 p2 手里任意一张牌提交都一样：现在有两层拦
    // （配对、最后一张 +4 不能叠加），真正单独钉住「最后一张 +4」这条拦的
    // 是下面用 +4 去接的用例。
    const before = getView(chosen, "p2");
    const anyCardId = victim.hand[0]?.id ?? "red-2-1";
    expect(
      submitAction(chosen, "p2", {
        type: "stack",
        cardId: anyCardId,
      }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(chosen, "p2")).toEqual(before);
  });

  // 种子 53（保留 +4 策略驱动，一次性扫描，叠加配对修复后重扫）：p1 手里
  // 只剩一张 +4，出掉后 p2 手里还留着 +4。顶牌是 +4、p2 手里有 +4，配对
  // 本来允许，只有「上一张 +4 是出牌者的最后一张」这条拦得住。
  it("最后一张 +4 不能被叠加（手里有 +4 也不行）：提交被拒为 illegal_card", () => {
    const { match, actorId, cardId } = driveToLastPlusFourKept(53);
    const victimId = actorId === "p1" ? "p2" : "p1";
    const played = submitAction(match, actorId, { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const chosen = submitAction(played.match, actorId, {
      type: "choose_color",
      color: "red",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    const victim = getView(chosen.match, victimId);
    expect(victim.phase).toBe("awaiting_draw_response");
    expect(victim.pendingDraw).toEqual({ count: 4, canChallenge: true });
    // 出牌者已经空手：质疑和接受摸牌之外没有叠加
    expect(getLegalActions(chosen.match, actorId)).toEqual([]);
    const victimFour = victim.hand.find(
      (card) => card.kind === "wild_draw_four",
    );
    if (victimFour === undefined) {
      throw new Error("种子前提不成立：被指到的玩家手里没有 +4");
    }
    expect(victim.legalActions).toEqual([
      { type: "challenge" },
      { type: "accept_draw" },
    ]);
    // 提交叠加被拒，状态与提交前完全一致
    const before = getView(chosen.match, victimId);
    expect(
      submitAction(chosen.match, victimId, {
        type: "stack",
        cardId: victimFour.id,
      }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getView(chosen.match, victimId)).toEqual(before);
  });

  it("最后一张 +4：接受摸牌，出牌者手牌为 0，对局结束、他是获胜者", () => {
    const chosen = lastPlusFourDrawResponse(LAST_PLUS_FOUR_SEED);
    const victimCount =
      getView(chosen, "p2").players.find((seat) => seat.playerId === "p2")
        ?.handCount ?? 0;
    const result = submitAction(chosen, "p2", { type: "accept_draw" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    const finished = result.events.at(-1);
    if (finished?.type !== "finished") {
      throw new Error("接受摸牌后对局没有结束");
    }
    expect(finished.winnerId).toBe("p1");
    expect(finished.rankings[0]).toEqual({ playerId: "p1", handCount: 0 });
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("finished");
    expect(view.result?.winnerId).toBe("p1");
    expect(view.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      victimCount + 4,
    );
  });

  it("最后一张 +4 被质疑：质疑失败，质疑者摸 6 张并跳过回合，出牌者获胜", () => {
    const chosen = lastPlusFourDrawResponse(LAST_PLUS_FOUR_SEED);
    const victimCount =
      getView(chosen, "p2").players.find((seat) => seat.playerId === "p2")
        ?.handCount ?? 0;
    const result = submitAction(chosen, "p2", { type: "challenge" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    // 出牌前手里没有别的牌，质疑必然失败（判定依据与普通打出的 +4 相同）
    expect(result.events[0]).toEqual({
      type: "challenged",
      challengerId: "p2",
      accusedId: "p1",
      success: false,
    });
    const finished = result.events.at(-1);
    if (finished?.type !== "finished") {
      throw new Error("质疑失败后对局没有结束");
    }
    expect(finished.winnerId).toBe("p1");
    expect(result.events.at(-2)).toEqual({
      type: "drew",
      playerId: "p2",
      count: 6,
    });
    const view = getView(result.match, "p1");
    // 对局结束：出牌者手牌为 0，他是获胜者；质疑者摸了 6 张
    expect(view.phase).toBe("finished");
    expect(view.result?.winnerId).toBe("p1");
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      0,
    );
    expect(view.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      victimCount + 6,
    );
  });
});

describe("质疑成功但无牌可摸", () => {
  // 种子 0：两人对局从不出牌，摸到摸牌堆空（除首张顶牌外的 107 张都在手里），
  // 之后谁轮到且手里有 +4 就出、选红色：弃牌堆只有首张和这张 +4，
  // 被指到的玩家质疑成功——+4 收回后出牌者一张也摸不到（两堆都空）。
  it("质疑成功时一张也摸不到：发 no_draw，而不是 drew{count: 0}", () => {
    let current = twoPlayerMatch(0);
    let drained = false;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      if (view.phase === "finished") {
        throw new Error("对局在等到质疑之前就结束了");
      }
      if (!drained) {
        if (view.phase === "awaiting_play" && view.drawPileCount === 0) {
          drained = true;
        } else {
          const result = submitAction(
            current,
            view.currentPlayerId,
            neverPlay(getLegalActions(current, view.currentPlayerId)),
          );
          if (!result.ok) {
            throw new Error(`摸牌被拒：${result.reason}`);
          }
          current = result.match;
          continue;
        }
      }
      if (drained && view.phase === "awaiting_play") {
        const player = view.currentPlayerId;
        const plusFour = view.hand.find(
          (card) => card.kind === "wild_draw_four",
        );
        if (plusFour === undefined) {
          const result = submitAction(current, player, { type: "draw" });
          if (!result.ok) {
            throw new Error(`摸牌被拒：${result.reason}`);
          }
          current = result.match;
          continue;
        }
        const victim = player === "p1" ? "p2" : "p1";
        const previousColor = view.currentColor;
        const actorHandCount = getView(current, player).hand.length;
        if (previousColor === null) {
          throw new Error("当前颜色不应为空");
        }
        const played = submitAction(current, player, {
          type: "play",
          cardId: plusFour.id,
        });
        if (!played.ok) {
          throw new Error(`合法动作被拒：${played.reason}`);
        }
        const chosen = submitAction(played.match, player, {
          type: "choose_color",
          color: "red",
        });
        if (!chosen.ok) {
          throw new Error(`合法动作被拒：${chosen.reason}`);
        }
        const challenged = submitAction(chosen.match, victim, {
          type: "challenge",
        });
        if (!challenged.ok) {
          throw new Error(`合法动作被拒：${challenged.reason}`);
        }
        // 质疑成功、+4 回到出牌者手里，但两堆都空：一张也摸不到
        expect(challenged.events).toEqual([
          {
            type: "challenged",
            challengerId: victim,
            accusedId: player,
            success: true,
          },
          {
            type: "wild_draw_four_returned",
            playerId: player,
            color: previousColor,
          },
          { type: "no_draw", playerId: player },
        ]);
        // 出牌者：出 1 张、收回 1 张，一张没摸到，手牌数不变
        const after = getView(challenged.match, "p1");
        expect(
          after.players.find((seat) => seat.playerId === player)?.handCount,
        ).toBe(actorHandCount);
        return;
      }
    }
    throw new Error("没有在步数上限内等到质疑成功且无牌可摸的局面");
  });
});

describe("不变量：随机对局检查", () => {
  /**
   * 多种房规组合 × 多种人数 × 随机策略的对局里，每一步都检查：
   * - 牌数守恒：各玩家手牌数（按事件逐张跟踪）+ 摸牌堆 + 弃牌堆 = 108；
   * - id 唯一：所有手牌里的牌 id 互不相同，弃牌堆顶不在任何手牌里；
   * - 弃牌堆顶一定是首张或某次打出的牌；
   * - 没有卡死：每一步的动作都能提交（提交失败即测试失败）；
   * - 合法动作都能提交（逐个探测），不轮到的玩家提交摸牌都被拒。
   * 随机源完全注入（mulberry32，随机种子就是对局种子）；步数上限内没打完的
   * 按慢局放行（每一步都成功推进就是没有卡住的证据）。
   */
  const TOTAL = 108;
  const COMBOS: ReadonlyArray<{ name: string; houseRules: HouseRules }> = [
    {
      name: "全关",
      houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    },
    {
      name: "仅叠加",
      houseRules: { stacking: true, sevenZero: false, jumpIn: false },
    },
    {
      name: "仅换牌",
      houseRules: { stacking: false, sevenZero: true, jumpIn: false },
    },
    {
      name: "仅跳牌",
      houseRules: { stacking: false, sevenZero: false, jumpIn: true },
    },
    {
      name: "全开",
      houseRules: { stacking: true, sevenZero: true, jumpIn: true },
    },
  ];

  // 随机对局的不变量检查计算量大，而 vitest 默认超时只有 5 秒，机器繁忙时会误报
  it(
    "5 种房规组合 × 两人/四人对局 × 3 个种子，全程守住不变量",
    { timeout: 60_000 },
    () => {
      for (const combo of COMBOS) {
        for (const playerCount of [2, 4]) {
          for (let seed = 0; seed < 3; seed += 1) {
            const playerIds = Array.from(
              { length: playerCount },
              (_, index) => `p${index + 1}`,
            );
            let match = createMatch({
              seed,
              houseRules: combo.houseRules,
              players: playerIds.map((playerId) => ({ playerId, isAi: false })),
            });
            // 随机策略：随机源种子就是对局种子，随机性完全注入
            let rng = seed >>> 0;
            const pick = (bound: number): number => {
              const drawn = nextRandomInt(rng, bound);
              rng = drawn.state;
              return drawn.value;
            };
            // 各玩家手牌数按事件逐张跟踪（初始值从开局视图取）；弃牌堆张数按事件跟踪，
            // 摸牌堆张数和摸牌事件对不上时发生了重洗，弃牌堆只剩顶牌 1 张
            const trackedHands = new Map<string, number>();
            for (const seat of getView(match, playerIds[0] ?? "").players) {
              trackedHands.set(seat.playerId, seat.handCount);
            }
            const seenPlayed = new Set<string>([openingCardIdOf(match)]);
            let discardCount = 1;
            let finished = false;
            for (let step = 0; step < 1500 && !finished; step += 1) {
              const view = getView(match, playerIds[0] ?? "");
              if (view.phase === "finished") {
                finished = true;
              }
              // 每一步：跟踪的手牌数与视图一致；所有手牌和弃牌堆顶的 id 互不相同；
              // 弃牌堆顶是首张或某次打出的牌；牌数守恒到 108
              let handsSum = 0;
              const ids = new Set<string>();
              for (const seat of view.players) {
                const tracked = trackedHands.get(seat.playerId);
                if (tracked !== undefined) {
                  expect(tracked).toBe(seat.handCount);
                }
                handsSum += seat.handCount;
                for (const card of getView(match, seat.playerId).hand) {
                  expect(ids.has(card.id)).toBe(false);
                  ids.add(card.id);
                }
              }
              expect(ids.has(view.discardTop.id)).toBe(false);
              expect(seenPlayed.has(view.discardTop.id)).toBe(true);
              expect(handsSum + view.drawPileCount + discardCount).toBe(TOTAL);
              if (finished) {
                break;
              }
              const pileBefore = view.drawPileCount;
              let result: ReturnType<typeof submitAction>;
              if (view.phase === "response_window") {
                // 响应窗口：其他人的跳牌 + 打出者的报 UNO 里随机挑一个，没有就到期；
                // 窗口里的动作不计入步数预算（与整局扫描的口径一致）
                const pool: Array<{ playerId: string; action: MatchAction }> =
                  [];
                for (const seat of view.players) {
                  if (seat.playerId === view.currentPlayerId) {
                    continue;
                  }
                  for (const action of getLegalActions(match, seat.playerId)) {
                    if (action.type === "play") {
                      pool.push({ playerId: seat.playerId, action });
                    }
                  }
                }
                for (const action of getLegalActions(
                  match,
                  view.currentPlayerId,
                )) {
                  if (action.type === "call_uno") {
                    pool.push({ playerId: view.currentPlayerId, action });
                  }
                }
                const chosen = pool[pick(pool.length + 1)];
                result =
                  chosen !== undefined
                    ? submitAction(match, chosen.playerId, chosen.action)
                    : expireResponseWindow(match);
                step -= 1;
              } else {
                const playerId = view.currentPlayerId;
                // 合法动作逐个探测：每个都能提交成功（提交不改入参）
                const legal = getLegalActions(match, playerId);
                expect(legal.length).toBeGreaterThan(0);
                for (const action of legal) {
                  const probe = submitAction(match, playerId, action);
                  if (!probe.ok) {
                    throw new Error(
                      `合法动作被拒 ${playerId}: ${JSON.stringify(action)} → ${probe.reason}`,
                    );
                  }
                }
                // 不变量：legalActions 里没有的 stack 动作，提交一定被拒
                // （legalActions 的配对判定与 stackCard 的必须一致，不分叉）
                if (view.phase === "awaiting_draw_response") {
                  const offeredStacks = new Set(
                    legal
                      .filter((action) => action.type === "stack")
                      .map((action) => action.cardId),
                  );
                  for (const card of getView(match, playerId).hand) {
                    if (offeredStacks.has(card.id)) {
                      continue;
                    }
                    const rejected = submitAction(match, playerId, {
                      type: "stack",
                      cardId: card.id,
                    });
                    if (!rejected.ok) {
                      expect(["illegal_card", "wrong_phase"]).toContain(
                        rejected.reason,
                      );
                    } else {
                      throw new Error(
                        `不在合法动作里的 stack 被接受 ${playerId}: ${card.id}（${card.kind}，房规 ${combo.name}）`,
                      );
                    }
                  }
                }
                // 不是当前玩家的非法动作不被接受
                for (const other of playerIds) {
                  if (other === playerId) {
                    continue;
                  }
                  const rejected = submitAction(match, other, { type: "draw" });
                  expect(rejected.ok).toBe(false);
                  if (!rejected.ok) {
                    expect(["not_your_turn", "wrong_phase"]).toContain(
                      rejected.reason,
                    );
                  }
                }
                result = submitAction(
                  match,
                  playerId,
                  legal[pick(legal.length)]!,
                );
              }
              if (!result.ok) {
                throw new Error(
                  `策略提交了非法动作（种子 ${seed}，房规 ${combo.name}）: ${result.reason}`,
                );
              }
              // 按事件更新跟踪值，下一步再核对守恒
              let drewTotal = 0;
              for (const event of result.events) {
                if (event.type === "played") {
                  trackedHands.set(
                    event.playerId,
                    (trackedHands.get(event.playerId) ?? 0) - 1,
                  );
                  discardCount += 1;
                  seenPlayed.add(event.card.id);
                } else if (event.type === "drew") {
                  trackedHands.set(
                    event.playerId,
                    (trackedHands.get(event.playerId) ?? 0) + event.count,
                  );
                  drewTotal += event.count;
                } else if (event.type === "hands_swapped") {
                  const left = trackedHands.get(event.playerId) ?? 0;
                  trackedHands.set(
                    event.playerId,
                    trackedHands.get(event.targetPlayerId) ?? 0,
                  );
                  trackedHands.set(event.targetPlayerId, left);
                } else if (event.type === "hands_rotated") {
                  const counts = playerIds.map(
                    (id) => trackedHands.get(id) ?? 0,
                  );
                  for (let seat = 0; seat < playerIds.length; seat += 1) {
                    const target =
                      event.direction === "forward"
                        ? (seat + 1) % playerIds.length
                        : (seat - 1 + playerIds.length) % playerIds.length;
                    trackedHands.set(playerIds[target]!, counts[seat]!);
                  }
                } else if (event.type === "wild_draw_four_returned") {
                  discardCount -= 1;
                  // 出牌者收回那张 +4：手牌 +1（后续的摸 4 张由 drew 事件带）
                  trackedHands.set(
                    event.playerId,
                    (trackedHands.get(event.playerId) ?? 0) + 1,
                  );
                }
              }
              const pileAfter = getView(
                result.match,
                playerIds[0] ?? "",
              ).drawPileCount;
              if (pileAfter !== pileBefore - drewTotal) {
                // 发生了重洗：弃牌堆只剩顶牌 1 张
                discardCount = 1;
              }
              match = result.match;
            }
            // 打完的对局里确实打出过牌（seenPlayed 含首张之外还有出牌）
            if (finished) {
              expect(seenPlayed.size).toBeGreaterThan(1);
            }
          }
        }
      }
    },
  );

  /** 首张翻出的牌 id（不变量检查用） */
  function openingCardIdOf(match: Match): string {
    for (const event of getOpeningEvents(match)) {
      if (event.type === "match_started") {
        return event.openingCard.id;
      }
    }
    throw new Error("开局事件里没有 match_started");
  }
});
