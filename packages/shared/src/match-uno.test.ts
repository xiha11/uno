// 报 UNO 与抓 UNO（响应窗口）的规则引擎测试。
// 种子是一次性脚本枚举出来的（已删），每个用例的局面写在注释里。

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
import type { HouseRules } from "./protocol.js";

const HOUSE_RULES = { stacking: false, sevenZero: false, jumpIn: false };

function twoPlayerMatch(
  seed: number,
  houseRules: HouseRules = HOUSE_RULES,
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

/** 永远挑第一个合法动作：能出就出，摸到能出的就出摸到的那张，窗口内报 UNO */
const firstAction: (actions: MatchAction[]) => MatchAction = (actions) =>
  actions[0]!;

/** 步数上限：防御驱动打不到目标状态时测试直接失败，而不是挂死 */
const MAX_STEPS = 20000;

/**
 * 用「能出就出」策略驱动对局，窗口内打出者报 UNO，直到 p1 轮到出牌、
 * 手牌恰好剩 2 张且能出指定牌型（不限牌型时任意可出的牌），返回那时的对局
 * 和要打出的那张牌。
 */
function driveToPenultimatePlay(
  seed: number,
  kind?: string,
  houseRules: HouseRules = HOUSE_RULES,
): { match: Match; cardId: string; card: MatchView["hand"][number] } {
  let current = twoPlayerMatch(seed, houseRules);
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
      const play = getLegalActions(current, "p1").find(
        (action): action is Extract<MatchAction, { type: "play" }> =>
          action.type === "play",
      );
      const card = view.hand.find((candidate) => candidate.id === play?.cardId);
      if (card !== undefined && (kind === undefined || card.kind === kind)) {
        return { match: current, cardId: card.id, card };
      }
    }
    const playerId = view.currentPlayerId;
    const actions = getLegalActions(current, playerId);
    // 跳牌房规开启时窗口在报 UNO 之后保持打开：打出者没有可做的动作了，
    // 让窗口到期（没报没抓算安全），驱动才能继续走向倒数第二张
    const result =
      actions.length === 0
        ? expireResponseWindow(current)
        : submitAction(current, playerId, firstAction(actions));
    if (!result.ok) {
      throw new Error(`策略提交了非法动作 ${playerId}: ${result.reason}`);
    }
    current = result.match;
  }
  throw new Error("对局没有在步数上限内等到倒数第二张");
}

describe("响应窗口的打开", () => {
  // 种子 7：p1 轮到出牌、手牌 2 张，可出的是数字牌（一次性扫描）。
  it("打出倒数第二张（数字牌）后进入响应窗口：牌已落地、打出者仍轮到、可报可抓", () => {
    const { match, cardId, card } = driveToPenultimatePlay(7, "number");
    expect(card.kind).toBe("number");
    const before = getView(match, "p1");
    const p2HandCount =
      before.players.find((seat) => seat.playerId === "p2")?.handCount ?? 0;
    const result = submitAction(match, "p1", { type: "play", cardId });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "played", playerId: "p1", card }]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("response_window");
    // 打出者仍然轮到（下一位不能行动），牌已在弃牌堆顶、颜色已更新
    expect(view.currentPlayerId).toBe("p1");
    expect(view.discardTop).toEqual(card);
    expect(view.currentColor).toBe("color" in card ? card.color : undefined);
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      1,
    );
    expect(view.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      p2HandCount,
    );
    // 窗口信息：打出者是 p1，还没报 UNO
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: false,
      unoPending: true,
    });
    // 合法动作：打出者报 UNO，其他人抓打出者
    expect(getLegalActions(result.match, "p1")).toEqual([{ type: "call_uno" }]);
    expect(getLegalActions(result.match, "p2")).toEqual([
      { type: "catch_uno", targetPlayerId: "p1" },
    ]);
  });

  it("窗口期间下一位玩家出牌或摸牌都被拒为 wrong_phase，状态不变", () => {
    const { match, cardId } = driveToPenultimatePlay(7, "number");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const before = getView(played.match, "p1");
    const p2Card = getView(played.match, "p2").hand[0];
    if (p2Card === undefined) {
      throw new Error("p2 的手牌是空的");
    }
    expect(
      submitAction(played.match, "p2", { type: "play", cardId: p2Card.id }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(submitAction(played.match, "p2", { type: "draw" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(getView(played.match, "p1")).toEqual(before);
  });

  it("responseWindow 只有 playerId、unoCalled 和 jumpIn 三个规定字段", () => {
    const { match, cardId } = driveToPenultimatePlay(7, "number");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const view = getView(played.match, "p2");
    expect(Object.keys(view.responseWindow ?? {}).sort()).toEqual([
      "jumpIn",
      "playerId",
      "unoCalled",
      "unoPending",
    ]);
  });

  // 种子 226：p1 先手，green-8-2 可出（不是倒数第二张）。
  it("打出的不是倒数第二张：不开窗口，正常轮到下一位", () => {
    const match = twoPlayerMatch(226);
    const result = submitAction(match, "p1", {
      type: "play",
      cardId: "green-8-2",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect("responseWindow" in view).toBe(false);
    expect(view.currentPlayerId).toBe("p2");
  });

  it("打出最后一张：直接结束，不开窗口、不产生 UNO 事件", () => {
    // 用倒数第二张的种子继续驱动：窗口内报 UNO，之后打到有人出最后一张
    let current = twoPlayerMatch(7);
    let lastPlay: { playerId: string; cardId: string } | null = null;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(current, "p1");
      if (lastPlay !== null) {
        break;
      }
      const playerId = view.currentPlayerId;
      const own = getView(current, playerId);
      if (
        view.phase === "awaiting_play" &&
        own.hand.length === 1 &&
        getLegalActions(current, playerId).some(
          (action) => action.type === "play",
        )
      ) {
        lastPlay = { playerId, cardId: own.hand[0]!.id };
        break;
      }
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
    if (lastPlay === null) {
      throw new Error("没有等到最后一张");
    }
    const result = submitAction(current, lastPlay.playerId, {
      type: "play",
      cardId: lastPlay.cardId,
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toEqual({
      type: "played",
      playerId: lastPlay.playerId,
      card: expect.anything(),
    });
    expect(result.events[1]?.type).toBe("finished");
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("finished");
    expect("responseWindow" in view).toBe(false);
    for (const event of result.events) {
      expect(["played", "finished"]).toContain(event.type);
    }
  });
});

describe("响应窗口的非法动作", () => {
  /** 构造一个 p1 刚打出倒数第二张数字牌的响应窗口对局 */
  function windowMatch(): Match {
    const { match, cardId } = driveToPenultimatePlay(7, "number");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    return played.match;
  }

  it("打出者抓自己、别人报 UNO、targetPlayerId 不是打出者，都被拒且状态不变", () => {
    const match = windowMatch();
    const before = getView(match, "p1");
    expect(
      submitAction(match, "p1", { type: "catch_uno", targetPlayerId: "p1" }),
    ).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(submitAction(match, "p2", { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(match, "p2", { type: "catch_uno", targetPlayerId: "p2" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(getView(match, "p1")).toEqual(before);
  });

  it("不在窗口期间报 UNO 或抓 UNO 都被拒为 wrong_phase", () => {
    const match = twoPlayerMatch(226);
    const before = getView(match, "p1");
    expect(submitAction(match, "p1", { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(match, "p2", { type: "catch_uno", targetPlayerId: "p1" }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(getView(match, "p1")).toEqual(before);
  });
});

/** 跳牌房规开启：窗口内报 UNO 之后窗口保持打开（留给跳牌和抓 UNO） */
const JUMP_IN_ON = { stacking: false, sevenZero: false, jumpIn: true };
/** 房规「叠加」开启 */
const STACKING_ON = { stacking: true, sevenZero: false, jumpIn: false };

describe("报 UNO", () => {
  // 种子 0：p1 轮到出牌、手牌 2 张，可出的是跳过（一次性扫描）。
  it("报 UNO（跳过）：uno_called、窗口立即关闭、下一位被跳过", () => {
    const { match, cardId, card } = driveToPenultimatePlay(0, "skip");
    expect(card.kind).toBe("skip");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const result = submitAction(played.match, "p1", { type: "call_uno" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "uno_called", playerId: "p1" },
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(result.match, "p1");
    // 窗口已关闭，跳过的效果已结算：p2 失去回合，仍轮到 p1 出最后一张
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect(view.currentColor).toBe("color" in card ? card.color : undefined);
    expect("responseWindow" in view).toBe(false);
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      1,
    );
    expect(getLegalActions(result.match, "p1").length).toBeGreaterThan(0);
    // 窗口关闭后不能再报
    expect(submitAction(result.match, "p1", { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
  });

  // 种子 20：p1 轮到出牌、手牌 2 张，可出的是 +2。
  // （旧种子 15 首张是反转，「两人对局反转跳起始玩家」修复后轨迹变了。）
  it("报 UNO（+2）：uno_called、窗口立即关闭、下一位摸两张并失去回合", () => {
    const { match, cardId, card } = driveToPenultimatePlay(20, "draw_two");
    expect(card.kind).toBe("draw_two");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const p2HandCount =
      getView(played.match, "p1").players.find((seat) => seat.playerId === "p2")
        ?.handCount ?? 0;
    const result = submitAction(played.match, "p1", { type: "call_uno" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "uno_called", playerId: "p1" },
      { type: "drew", playerId: "p2", count: 2 },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    // p2 摸了两张并失去回合，仍轮到打出者 p1
    expect(view.currentPlayerId).toBe("p1");
    expect(view.currentColor).toBe("color" in card ? card.color : undefined);
    expect(view.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      p2HandCount + 2,
    );
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      1,
    );
  });

  // 种子 13：p1 轮到出牌、手牌 2 张，可出的是万能牌。
  it("报 UNO（万能牌）：选色后开窗口，报 UNO 立即关闭并轮到下一位", () => {
    const { match, cardId, card } = driveToPenultimatePlay(13, "wild");
    expect(card.kind).toBe("wild");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    // 万能牌先等选颜色：还没开窗口
    const choice = getView(played.match, "p1");
    expect(choice.phase).toBe("awaiting_choice");
    expect("responseWindow" in choice).toBe(false);
    const chosen = submitAction(played.match, "p1", {
      type: "choose_color",
      color: "red",
    });
    if (!chosen.ok) {
      throw new Error(`合法动作被拒：${chosen.reason}`);
    }
    expect(chosen.events).toEqual([
      { type: "color_chosen", playerId: "p1", color: "red" },
    ]);
    const window = getView(chosen.match, "p1");
    expect(window.phase).toBe("response_window");
    expect(window.currentColor).toBe("red");
    expect(window.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: false,
      unoPending: true,
    });
    const result = submitAction(chosen.match, "p1", { type: "call_uno" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "uno_called", playerId: "p1" }]);
    const view = getView(result.match, "p1");
    // 万能牌的效果：轮到下一位
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.currentColor).toBe("red");
    expect("responseWindow" in view).toBe(false);
  });

  // 种子 13：p1 打出倒数第二张的万能牌（跳牌房规开启）。顶牌是万能牌、不能跳：
  // 窗口里报完 UNO 没有任何人的合法动作，窗口立即关闭并结算（统一规则）。
  it("报 UNO（跳牌开启但顶牌不可跳）：窗口立即关闭并轮到下一位", () => {
    const { match, cardId, card } = driveToPenultimatePlay(
      13,
      "wild",
      JUMP_IN_ON,
    );
    expect(card.kind).toBe("wild");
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
    const window = getView(chosen.match, "p1");
    expect(window.phase).toBe("response_window");
    expect(window.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      // 顶牌是万能牌：窗口不能用来跳牌
      jumpIn: false,
      unoPending: true,
    });
    const result = submitAction(chosen.match, "p1", { type: "call_uno" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "uno_called", playerId: "p1" }]);
    const view = getView(result.match, "p1");
    // 没有合法动作留在窗口里：立即关闭并结算（万能牌轮到下一位）
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.currentColor).toBe("red");
    expect("responseWindow" in view).toBe(false);
  });

  it("重复报 UNO 被拒：跳牌房规开启时窗口保持打开，报过之后不能再报", () => {
    const { match, cardId } = driveToPenultimatePlay(7, "number", JUMP_IN_ON);
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    expect(getView(played.match, "p1").phase).toBe("response_window");
    const first = submitAction(played.match, "p1", { type: "call_uno" });
    if (!first.ok) {
      throw new Error(`合法动作被拒：${first.reason}`);
    }
    expect(first.events).toEqual([{ type: "uno_called", playerId: "p1" }]);
    const view = getView(first.match, "p1");
    // 跳牌房规开启：窗口保持打开，打出者已报过、没有合法动作
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: true,
      jumpIn: true,
      unoPending: true,
    });
    expect(getLegalActions(first.match, "p1")).toEqual([]);
    expect(getLegalActions(first.match, "p2")).toEqual([
      { type: "catch_uno", targetPlayerId: "p1" },
    ]);
    // 重复报被拒且状态不变
    const before = getView(first.match, "p1");
    expect(submitAction(first.match, "p1", { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(getView(first.match, "p1")).toEqual(before);
  });
});

describe("抓 UNO", () => {
  // 种子 0：p1 打出倒数第二张的跳过，p2 在窗口内抓 UNO。
  it("抓 UNO 成功：打出者罚摸 2 张、uno_caught、窗口关闭、效果结算，对局正常继续", () => {
    const { match, cardId, card } = driveToPenultimatePlay(0, "skip");
    expect(card.kind).toBe("skip");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const drawPileCount = getView(played.match, "p1").drawPileCount;
    const result = submitAction(played.match, "p2", {
      type: "catch_uno",
      targetPlayerId: "p1",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "uno_caught", playerId: "p1", byPlayerId: "p2" },
      { type: "drew", playerId: "p1", count: 2 },
      { type: "skipped", playerId: "p2" },
    ]);
    const view = getView(result.match, "p1");
    // 窗口已关闭，跳过的效果已结算：p2 失去回合，仍轮到打出者 p1
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p1");
    expect("responseWindow" in view).toBe(false);
    // p1 被罚摸 2 张：手牌 1 + 2 = 3 张，摸牌堆少 2 张
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      3,
    );
    expect(view.drawPileCount).toBe(drawPileCount - 2);
    // 对局正常继续：轮到 p1，能行动
    expect(getLegalActions(result.match, "p1").length).toBeGreaterThan(0);
  });

  it("抓 UNO 失败：没有惩罚、uno_catch_failed、窗口保持打开", () => {
    // 跳牌房规开启：打出者先报 UNO（窗口保持打开），再由 p2 抓
    const { match, cardId } = driveToPenultimatePlay(7, "number", JUMP_IN_ON);
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const called = submitAction(played.match, "p1", { type: "call_uno" });
    if (!called.ok) {
      throw new Error(`合法动作被拒：${called.reason}`);
    }
    const before = getView(called.match, "p1");
    const result = submitAction(called.match, "p2", {
      type: "catch_uno",
      targetPlayerId: "p1",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "uno_catch_failed", byPlayerId: "p2", targetPlayerId: "p1" },
    ]);
    const view = getView(result.match, "p1");
    // 没有任何惩罚：手牌、摸牌堆、阶段都不变，窗口仍然打开
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: true,
      jumpIn: true,
      unoPending: true,
    });
    expect(view.players).toEqual(before.players);
    expect(view.drawPileCount).toBe(before.drawPileCount);
    // 抓 UNO 之后 p2 还能再抓（但同样失败），窗口等报 UNO 之外的途径关闭
    expect(getLegalActions(result.match, "p2")).toEqual([
      { type: "catch_uno", targetPlayerId: "p1" },
    ]);
  });

  // 种子 25：p1 打出倒数第二张的 green-7-2 开出有 UNO 要报的响应窗口（跳牌房规开启），
  // p2 手里有完全相同的 green-7-1。抓 UNO 成功后窗口里还有 p2 的跳牌动作：
  // 窗口不关（UNO 已决、不能再抓），留到窗口到期才结算这张数字牌。
  it("抓 UNO 成功（跳牌开启、顶牌可跳）：窗口不关、不能再抓，别人跳入后到期才结算", () => {
    const { match, cardId, card } = driveToPenultimatePlay(
      25,
      "number",
      JUMP_IN_ON,
    );
    expect(card).toEqual({
      id: "green-7-2",
      kind: "number",
      color: "green",
      value: 7,
    });
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const window = getView(played.match, "p1");
    expect(window.phase).toBe("response_window");
    expect(window.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      unoPending: true,
    });
    // p2 的合法动作：跳牌在前、抓 UNO 在后
    expect(getLegalActions(played.match, "p2")).toEqual([
      { type: "play", cardId: "green-7-1" },
      { type: "catch_uno", targetPlayerId: "p1" },
    ]);
    const caught = submitAction(played.match, "p2", {
      type: "catch_uno",
      targetPlayerId: "p1",
    });
    if (!caught.ok) {
      throw new Error(`合法动作被拒：${caught.reason}`);
    }
    expect(caught.events).toEqual([
      { type: "uno_caught", playerId: "p1", byPlayerId: "p2" },
      { type: "drew", playerId: "p1", count: 2 },
    ]);
    const view = getView(caught.match, "p1");
    // 窗口里还有 p2 的跳牌动作：窗口保持打开，UNO 已决（不能再抓、打出者不能补报）
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    });
    // 罚摸已生效：p1 手牌 1 + 2 = 3 张
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      3,
    );
    expect(getLegalActions(caught.match, "p2")).toEqual([
      { type: "play", cardId: "green-7-1" },
    ]);
    expect(getLegalActions(caught.match, "p1")).toEqual([]);
    // p2 跳入：牌落地，为这张新顶牌重新打开响应窗口（出牌者是 p2）
    const jumped = submitAction(caught.match, "p2", {
      type: "play",
      cardId: "green-7-1",
    });
    if (!jumped.ok) {
      throw new Error(`合法动作被拒：${jumped.reason}`);
    }
    const jumpView = getView(jumped.match, "p1");
    expect(jumpView.phase).toBe("response_window");
    expect(jumpView.currentPlayerId).toBe("p2");
    expect(jumpView.discardTop).toEqual({
      id: "green-7-1",
      kind: "number",
      color: "green",
      value: 7,
    });
    expect(jumpView.responseWindow).toEqual({
      playerId: "p2",
      unoCalled: false,
      jumpIn: true,
      // p2 跳入后还剩 5 张：新窗口里没有 UNO 要报
      unoPending: false,
    });
    // 新窗口到期：数字牌结算，两人对局里 p2 的下一位是 p1
    const expired = expireResponseWindow(jumped.match);
    if (!expired.ok) {
      throw new Error(`到期被拒：${expired.reason}`);
    }
    expect(expired.events).toEqual([]);
    const afterExpire = getView(expired.match, "p1");
    expect(afterExpire.phase).toBe("awaiting_play");
    expect(afterExpire.currentPlayerId).toBe("p1");
    expect("responseWindow" in afterExpire).toBe(false);
  });

  // 种子 13：p1 打出倒数第二张的万能牌（跳牌房规开启）。顶牌是万能牌、不能跳：
  // 抓 UNO 成功后窗口里没有任何人的合法动作，窗口立即关闭并结算。
  it("抓 UNO 成功（跳牌开启但顶牌不可跳）：窗口立即关闭并轮到下一位", () => {
    const { match, cardId } = driveToPenultimatePlay(13, "wild", JUMP_IN_ON);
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
    const result = submitAction(chosen.match, "p2", {
      type: "catch_uno",
      targetPlayerId: "p1",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "uno_caught", playerId: "p1", byPlayerId: "p2" },
      { type: "drew", playerId: "p1", count: 2 },
    ]);
    const view = getView(result.match, "p1");
    // 立即离开响应窗口：万能牌结算轮到下一位
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.currentColor).toBe("red");
    expect("responseWindow" in view).toBe(false);
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      3,
    );
  });
});

describe("倒数第二张是 +4", () => {
  // 种子 74：p1 轮到出牌、手牌 2 张，其中 +4 可出（一次性扫描；
  // 首张是跳过的旧种子 34 在「首张跳过跳起始玩家」修复后轨迹变了）。
  // 选完颜色才开窗口；窗口关闭后下一位带着 4 张进入等待摸牌回应（可质疑），
  // 质疑成败依据是打出那一刻的事实（手里有没有打出前当前颜色的牌）。
  function windowAfterChoice(): {
    match: Match;
    challengeable: boolean;
  } {
    const { match, cardId, card } = driveToPenultimatePlay(
      74,
      "wild_draw_four",
    );
    expect(card.kind).toBe("wild_draw_four");
    // 打出之前的当前颜色和留下的那张牌（判定依据从可观察的状态算出来）
    const before = getView(match, "p1");
    const previousColor = before.currentColor;
    const remaining = before.hand.find((candidate) => candidate.id !== cardId);
    if (remaining === undefined || previousColor === null) {
      throw new Error("局面不符合预期");
    }
    const expected =
      remaining.kind !== "wild" &&
      remaining.kind !== "wild_draw_four" &&
      remaining.color === previousColor;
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
    const view = getView(chosen.match, "p1");
    expect(view.phase).toBe("response_window");
    expect(view.currentColor).toBe("blue");
    return { match: chosen.match, challengeable: expected };
  }

  it("选色后开窗口，报 UNO 关闭后下一位进入等待摸牌回应，质疑判定依据保留", () => {
    const { match, challengeable } = windowAfterChoice();
    const result = submitAction(match, "p1", { type: "call_uno" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "uno_called", playerId: "p1" }]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_draw_response");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.currentColor).toBe("blue");
    // 被指到的 p2 本人才可以质疑；打出者 p1 看到的是 false
    expect(getView(result.match, "p2").pendingDraw).toEqual({
      count: 4,
      canChallenge: true,
    });
    expect(view.pendingDraw).toEqual({ count: 4, canChallenge: false });
    expect("responseWindow" in view).toBe(false);
    // 质疑成败与打出那一刻的事实一致（打出者当时手里只剩一张牌）
    const challenged = submitAction(result.match, "p2", { type: "challenge" });
    if (!challenged.ok) {
      throw new Error(`合法动作被拒：${challenged.reason}`);
    }
    expect(challenged.events[0]).toEqual({
      type: "challenged",
      challengerId: "p2",
      accusedId: "p1",
      success: challengeable,
    });
  });

  it("抓 UNO 成功：罚摸 2 张、窗口关闭、下一位照样进入等待摸牌回应", () => {
    const { match } = windowAfterChoice();
    const result = submitAction(match, "p2", {
      type: "catch_uno",
      targetPlayerId: "p1",
    });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([
      { type: "uno_caught", playerId: "p1", byPlayerId: "p2" },
      { type: "drew", playerId: "p1", count: 2 },
    ]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_draw_response");
    expect(getView(result.match, "p2").pendingDraw).toEqual({
      count: 4,
      canChallenge: true,
    });
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      3,
    );
  });
});

describe("叠加房规下的响应窗口", () => {
  // 种子 50（叠加开启）：p1 轮到出牌、手牌 2 张，可出的是 +2（一次性扫描；
  // 旧种子 11 首张是 +2，「首张 +2 跳起始玩家」修复后轨迹变了）。
  it("倒数第二张是 +2：报 UNO 关闭后下一位带着累计 2 进入等待摸牌回应", () => {
    const { match, cardId, card } = driveToPenultimatePlay(
      50,
      "draw_two",
      STACKING_ON,
    );
    expect(card.kind).toBe("draw_two");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const result = submitAction(played.match, "p1", { type: "call_uno" });
    if (!result.ok) {
      throw new Error(`合法动作被拒：${result.reason}`);
    }
    expect(result.events).toEqual([{ type: "uno_called", playerId: "p1" }]);
    const view = getView(result.match, "p1");
    // +2 的效果在窗口关闭后结算：下一位（p2）带累计 2 进入等待摸牌回应，不可质疑
    expect(view.phase).toBe("awaiting_draw_response");
    expect(view.currentPlayerId).toBe("p2");
    expect(view.pendingDraw).toEqual({ count: 2, canChallenge: false });
    expect("responseWindow" in view).toBe(false);
    expect(view.players.find((seat) => seat.playerId === "p2")?.handCount).toBe(
      getView(played.match, "p1").players.find((seat) => seat.playerId === "p2")
        ?.handCount ?? 0,
    );
  });
});

describe("响应窗口到期", () => {
  it("到期：窗口关闭并结算效果，没报没抓没有任何惩罚", () => {
    // 种子 7：p1 打出倒数第二张的数字牌，谁都没动作，窗口到期
    const { match, cardId, card } = driveToPenultimatePlay(7, "number");
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const drawPileCount = getView(played.match, "p1").drawPileCount;
    const result = expireResponseWindow(played.match);
    if (!result.ok) {
      throw new Error(`到期被拒：${result.reason}`);
    }
    // 没报没抓算安全：没有 UNO 事件、没有摸牌事件，只有效果结算
    expect(result.events).toEqual([]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    // 数字牌的效果：轮到下一位
    expect(view.currentPlayerId).toBe("p2");
    expect("responseWindow" in view).toBe(false);
    // 没有任何惩罚：p1 还是 1 张，摸牌堆不变
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      1,
    );
    expect(view.drawPileCount).toBe(drawPileCount);
    expect(view.currentColor).toBe("color" in card ? card.color : undefined);
    // 对局正常继续
    expect(getLegalActions(result.match, "p2").length).toBeGreaterThan(0);
  });

  it("到期在跳牌房规开启、打出者报过 UNO 之后同样生效", () => {
    const { match, cardId } = driveToPenultimatePlay(7, "number", JUMP_IN_ON);
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const called = submitAction(played.match, "p1", { type: "call_uno" });
    if (!called.ok) {
      throw new Error(`合法动作被拒：${called.reason}`);
    }
    const result = expireResponseWindow(called.match);
    if (!result.ok) {
      throw new Error(`到期被拒：${result.reason}`);
    }
    expect(result.events).toEqual([]);
    const view = getView(result.match, "p1");
    expect(view.phase).toBe("awaiting_play");
    expect(view.currentPlayerId).toBe("p2");
    expect("responseWindow" in view).toBe(false);
  });

  it("不在窗口期间调用 expireResponseWindow 返回拒绝且状态不变", () => {
    const match = twoPlayerMatch(226);
    const before = getView(match, "p1");
    expect(expireResponseWindow(match)).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(getView(match, "p1")).toEqual(before);
  });
});

describe("「有 UNO 要报」的窗口的条件", () => {
  // 种子 226（跳牌开启）：p1 先手、手牌 7 张，green-8-2 与顶牌 blue-8-1 同数字可出
  // ——打出的不是倒数第二张，只开跳牌窗口，没有 UNO 要报。
  it("窗口里没有 UNO 要报（跳牌窗口）：打出者没有动作，别人只能跳牌，报/抓 UNO 都被拒", () => {
    const opened = submitAction(twoPlayerMatch(226, JUMP_IN_ON), "p1", {
      type: "play",
      cardId: "green-8-2",
    });
    if (!opened.ok) {
      throw new Error(`合法动作被拒：${opened.reason}`);
    }
    const view = getView(opened.match, "p1");
    expect(view.phase).toBe("response_window");
    // 窗口里没有 UNO 要报：打出者手里还有 6 张
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    });
    expect(view.players.find((seat) => seat.playerId === "p1")?.handCount).toBe(
      6,
    );
    // 打出者没有动作（没有 UNO 可报），其他人没有报/抓 UNO 的动作（只剩能跳的 play）
    expect(getLegalActions(opened.match, "p1")).toEqual([]);
    expect(
      getLegalActions(opened.match, "p2").some(
        (action) => action.type === "catch_uno" || action.type === "call_uno",
      ),
    ).toBe(false);
    // 报 UNO、抓 UNO 都被拒绝，状态不变（打出者不被罚摸）
    const before = getView(opened.match, "p1");
    expect(submitAction(opened.match, "p1", { type: "call_uno" })).toEqual({
      ok: false,
      reason: "wrong_phase",
    });
    expect(
      submitAction(opened.match, "p2", {
        type: "catch_uno",
        targetPlayerId: "p1",
      }),
    ).toEqual({ ok: false, reason: "wrong_phase" });
    expect(getView(opened.match, "p1")).toEqual(before);
  });

  it("是「有 UNO 要报」的窗口（打出倒数第二张）时行为不变：打出者可报、别人可抓，unoPending 是 true", () => {
    const { match, cardId } = driveToPenultimatePlay(7, "number", JUMP_IN_ON);
    const played = submitAction(match, "p1", { type: "play", cardId });
    if (!played.ok) {
      throw new Error(`合法动作被拒：${played.reason}`);
    }
    const view = getView(played.match, "p1");
    expect(view.responseWindow).toEqual({
      playerId: "p1",
      unoCalled: false,
      jumpIn: true,
      unoPending: true,
    });
    expect(getLegalActions(played.match, "p1")).toEqual([{ type: "call_uno" }]);
    expect(getLegalActions(played.match, "p2")).toEqual([
      { type: "catch_uno", targetPlayerId: "p1" },
    ]);
  });
});

describe("整局回归：响应窗口", () => {
  /**
   * 打完整局并记录每步各座位视图和累计事件；maxSteps 内没打完返回 null。
   * 轮次动作按「能出就出」策略；响应窗口按 windowPolicy 处理：
   * "call" 打出者报 UNO，"expire" 让窗口到期（没报没抓算安全）。
   * 注意「每个窗口都抓」的策略打不完对局：被抓的打出者回到 3 张，
   * 谁都无法以 1 张牌起手出最后一张——这是规则的推论，引擎没有卡住。
   */
  function playWholeMatch(
    seed: number,
    playerCount: number,
    windowPolicy: "call" | "expire",
    maxSteps = MAX_STEPS,
  ): { events: MatchEvent[]; views: MatchView[][] } | null {
    const playerIds = Array.from(
      { length: playerCount },
      (_, index) => `p${index + 1}`,
    );
    let match = createMatch({
      seed,
      houseRules: HOUSE_RULES,
      players: playerIds.map((playerId) => ({ playerId, isAi: false })),
    });
    const views: MatchView[][] = [];
    const events: MatchEvent[] = [];
    for (let step = 0; step < maxSteps; step += 1) {
      const view = getView(match, playerIds[0] ?? "");
      if (view.phase === "finished") {
        views.push(playerIds.map((id) => getView(match, id)));
        return { events, views };
      }
      let result: ReturnType<typeof submitAction>;
      if (view.phase === "response_window") {
        const window = view.responseWindow;
        if (window === undefined) {
          throw new Error("响应窗口阶段没有 responseWindow");
        }
        result =
          windowPolicy === "expire"
            ? expireResponseWindow(match)
            : submitAction(match, window.playerId, { type: "call_uno" });
      } else {
        const playerId = view.currentPlayerId;
        result = submitAction(
          match,
          playerId,
          firstAction(getLegalActions(match, playerId)),
        );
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

  /** 驱动对局直到出现 targetCatches 次「抓 UNO 成功」，返回累计事件 */
  function playWithCatches(
    seed: number,
    playerCount: number,
    targetCatches: number,
  ): MatchEvent[] {
    const playerIds = Array.from(
      { length: playerCount },
      (_, index) => `p${index + 1}`,
    );
    let match = createMatch({
      seed,
      houseRules: HOUSE_RULES,
      players: playerIds.map((playerId) => ({ playerId, isAi: false })),
    });
    const events: MatchEvent[] = [];
    let catches = 0;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const view = getView(match, playerIds[0] ?? "");
      if (view.phase === "finished" || catches >= targetCatches) {
        return events;
      }
      let result: ReturnType<typeof submitAction>;
      if (view.phase === "response_window") {
        const window = view.responseWindow;
        if (window === undefined) {
          throw new Error("响应窗口阶段没有 responseWindow");
        }
        const catcher = playerIds.find((id) => id !== window.playerId) ?? "";
        result = submitAction(match, catcher, {
          type: "catch_uno",
          targetPlayerId: window.playerId,
        });
      } else {
        const playerId = view.currentPlayerId;
        result = submitAction(
          match,
          playerId,
          firstAction(getLegalActions(match, playerId)),
        );
      }
      if (!result.ok) {
        throw new Error(`策略提交了非法动作：${result.reason}`);
      }
      catches += result.events.filter(
        (event) => event.type === "uno_caught",
      ).length;
      events.push(...result.events);
      match = result.match;
    }
    throw new Error("对局没有在步数上限内等到抓 UNO");
  }

  it("报 UNO 和到期两种窗口策略都能打完整局，且各自确定性成立", () => {
    for (const policy of ["call", "expire"] as const) {
      for (const [seed, count] of [
        [1, 2],
        [2, 5],
        [3, 4],
      ] as const) {
        const first = playWholeMatch(seed, count, policy);
        expect(first).not.toBeNull();
        const second = playWholeMatch(seed, count, policy);
        expect(second).toEqual(first);
        // 每一步窗口打开时 responseWindow 都只有规定字段
        for (const stepViews of first?.views ?? []) {
          for (const view of stepViews) {
            if (view.phase === "response_window") {
              expect(Object.keys(view.responseWindow ?? {}).sort()).toEqual([
                "jumpIn",
                "playerId",
                "unoCalled",
                "unoPending",
              ]);
            }
          }
        }
      }
    }
  });

  it("到期策略整局：打出者没报 UNO 也没被抓，事件里没有 uno_called 和 uno_caught", () => {
    const whole = playWholeMatch(1, 2, "expire");
    expect(whole).not.toBeNull();
    const events = whole?.events ?? [];
    expect(events.some((event) => event.type === "uno_called")).toBe(false);
    expect(events.some((event) => event.type === "uno_caught")).toBe(false);
    expect(events.at(-1)?.type).toBe("finished");
  });

  it("抓 UNO：倒数第二张之后被抓就罚摸 2 张，uno_caught 与 drew(2) 成对出现", () => {
    const events = playWithCatches(1, 2, 3);
    expect(events.filter((event) => event.type === "uno_caught")).toHaveLength(
      3,
    );
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
      if (event?.type === "uno_caught") {
        expect(events[index + 1]).toEqual({
          type: "drew",
          playerId: event.playerId,
          count: 2,
        });
      }
    }
  });
});
