import { describe, expect, it } from "vitest";
import type { RoomSnapshot } from "@uno/client-core";
import { houseRuleSwitches } from "./houseRuleSwitches";

// 大厅房规开关的纯函数：三条房规各自的固定文案、勾选状态与能否修改。

// 大厅快照样本：阿明（p1）是房主，「我」也是 p1；小蓝（p2）是另一位玩家。
function lobbySnapshot(): RoomSnapshot {
  return {
    roomCode: "AB2D",
    state: "lobby",
    hostPlayerId: "p1",
    seats: [
      {
        playerId: "p1",
        nickname: "阿明",
        isAi: false,
        connected: true,
        takeover: false,
      },
      {
        playerId: "p2",
        nickname: "小蓝",
        isAi: false,
        connected: true,
        takeover: false,
      },
    ],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    you: { playerId: "p1" },
  };
}

describe("房规开关", () => {
  it("三条房规各一个开关，说明文案与任务书给的固定文案一致", () => {
    const switches = houseRuleSwitches(lobbySnapshot(), { pending: false });
    expect(switches.map((rule) => rule.key)).toEqual([
      "stacking",
      "sevenZero",
      "jumpIn",
    ]);
    expect(switches.map((rule) => rule.label)).toEqual([
      "叠加",
      "7/0 换牌",
      "跳牌",
    ]);
    expect(switches.map((rule) => rule.description)).toEqual([
      "被 +2 或 +4 指到时，可以用自己的 +2 或 +4 接下去，把要摸的张数累加给下一位。",
      "打出 7 时和选定的玩家交换手牌，打出 0 时所有玩家按出牌方向轮换手牌。",
      "手里有和弃牌堆顶完全相同的牌时，可以在短时间窗口内抢先打出。",
    ]);
  });

  it("勾选状态以快照里的房规为准", () => {
    const snapshot = lobbySnapshot();
    snapshot.houseRules = { stacking: true, sevenZero: false, jumpIn: true };
    const switches = houseRuleSwitches(snapshot, { pending: false });
    expect(switches.map((rule) => rule.checked)).toEqual([true, false, true]);
  });

  it("房主在大厅且不在途时三条都能改", () => {
    const switches = houseRuleSwitches(lobbySnapshot(), { pending: false });
    expect(switches.map((rule) => rule.disabled)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("不是房主时三条全部禁用（以快照为准，房主转移后自动变禁用）", () => {
    const snapshot = lobbySnapshot();
    snapshot.you = { playerId: "p2" };
    const switches = houseRuleSwitches(snapshot, { pending: false });
    expect(switches.map((rule) => rule.disabled)).toEqual([true, true, true]);
  });

  it("房间不在大厅状态或提交在途时禁用", () => {
    const inMatch = lobbySnapshot();
    inMatch.state = "match";
    expect(
      houseRuleSwitches(inMatch, { pending: false }).map(
        (rule) => rule.disabled,
      ),
    ).toEqual([true, true, true]);

    expect(
      houseRuleSwitches(lobbySnapshot(), { pending: true }).map(
        (rule) => rule.disabled,
      ),
    ).toEqual([true, true, true]);
  });
});
