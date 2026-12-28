import { describe, expect, it } from "vitest";
import type { RoomSeat, RoomSnapshot } from "@uno/client-core";
import { hostBadge, seatBadges } from "./seatBadges";

// 座位徽章（大厅座位列表）：房主 / 我 / AI / 托管中 / 连接中断。
function roomWith(seat: RoomSeat): RoomSnapshot {
  return {
    roomCode: "AB2D",
    state: "lobby",
    hostPlayerId: "p1",
    seats: [seat],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    you: { playerId: "p1" },
  };
}

function seat(overrides: Partial<RoomSeat>): RoomSeat {
  return {
    playerId: "p1",
    nickname: "阿明",
    isAi: false,
    connected: true,
    takeover: false,
    ...overrides,
  };
}

describe("座位徽章", () => {
  it("托管中的座位显示「托管中」", () => {
    const room = roomWith(seat({ takeover: true }));
    expect(seatBadges(room.seats[0], room)).toEqual([
      { text: "房主" },
      { text: "我" },
      { text: "托管中" },
    ]);
  });

  it("AI 座位和普通座位不显示「托管中」", () => {
    const ai = roomWith(seat({ playerId: "p2", nickname: "小蓝", isAi: true }));
    expect(seatBadges(ai.seats[0], ai)).toEqual([{ text: "AI" }]);

    const normal = roomWith(seat({ playerId: "p2", nickname: "小蓝" }));
    expect(seatBadges(normal.seats[0], normal)).toEqual([]);
  });

  it("断线的托管座位同时显示「托管中」和「连接中断」", () => {
    const room = roomWith(seat({ takeover: true, connected: false }));
    expect(seatBadges(room.seats[0], room)).toEqual([
      { text: "房主" },
      { text: "我" },
      { text: "托管中" },
      { text: "连接中断", disconnected: true },
    ]);
  });
});

// 牌桌与结算页的房主标记（本次任务）：对局页和结算页的座位块上，房主
// 带和大厅一致的「房主」徽章。判定只看 playerId 是否等于快照的 hostPlayerId
describe("牌桌与结算页的房主徽章", () => {
  it("房主的 playerId 返回「房主」徽章", () => {
    expect(hostBadge("p1", "p1")).toEqual({ text: "房主" });
  });

  it("非房主的 playerId 不返回徽章", () => {
    expect(hostBadge("p2", "p1")).toBeUndefined();
  });

  it("AI 座位的 playerId 不是房主时不带「房主」徽章（房主只会是真人，见规格）", () => {
    // 房主指向真人 p1，AI 座位的 playerId 是 p3：判定只做相等比较，
    // AI 座位永远不会命中
    expect(hostBadge("p3", "p1")).toBeUndefined();
  });

  it("大厅 seatBadges 里的房主徽章与牌桌用的是同一份", () => {
    const room = roomWith(seat({}));
    expect(seatBadges(room.seats[0], room)).toContainEqual(
      hostBadge("p1", room.hostPlayerId),
    );
  });

  it("结算标题行：获胜者是房主时标题旁拿到「房主」徽章，不是房主时拿不到", () => {
    // 标题行把 result.winnerId 传给同一份 hostBadge 判定
    expect(hostBadge("p1", "p1")).toEqual({ text: "房主" });
    expect(hostBadge("p2", "p1")).toBeUndefined();
  });
});
