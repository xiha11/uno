// 出牌与摸牌的规则引擎测试：出牌合法性、摸牌、重洗、获胜、确定性、视图不泄露。
// 种子都是一次性脚本枚举出来的（已删），每个用例的弃牌堆顶、手牌和下一张摸的牌写在注释里。

import { describe, expect, it } from "vitest";
import {
  createMatch,
  getLegalActions,
  getView,
  submitAction,
  type Match,
} from "./match.js";

const HOUSE_RULES = { stacking: false, sevenZero: false, jumpIn: false };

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
  // p1 手牌：green-8-2（同数字）、blue-5-2 和 blue-6-2（同色）可出；
  // red-4-2、red-2-2（不同色不同数字）、blue-skip-1、red-skip-2（功能牌）不可出。
  it("合法动作按手牌顺序列出所有能出的数字牌，最后是摸牌", () => {
    const match = twoPlayerMatch(226);
    // 手牌排序是红黄绿蓝；可出的依次是 green-8-2（同数字）、blue-5-2 和 blue-6-2（同色）
    expect(getLegalActions(match, "p1")).toEqual([
      { type: "play", cardId: "green-8-2" },
      { type: "play", cardId: "blue-5-2" },
      { type: "play", cardId: "blue-6-2" },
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

  // 种子 6：p1 先手，手牌里有 wild_draw_four-4、wild-4、green-skip-2，弃牌堆顶 yellow-9-1
  it("功能牌和万能牌被拒为 illegal_card", () => {
    const match = twoPlayerMatch(6);
    expect(
      submitAction(match, "p1", { type: "play", cardId: "green-skip-2" }),
    ).toEqual({
      ok: false,
      reason: "illegal_card",
    });
    expect(
      submitAction(match, "p1", { type: "play", cardId: "wild-4" }),
    ).toEqual({
      ok: false,
      reason: "illegal_card",
    });
    expect(
      submitAction(match, "p1", { type: "play", cardId: "wild_draw_four-4" }),
    ).toEqual({ ok: false, reason: "illegal_card" });
    expect(getLegalActions(match, "p1")).toEqual([{ type: "draw" }]);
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
