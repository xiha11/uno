import { describe, expect, it } from "vitest";
import type { RoomSeat, RoomSnapshot } from "@uno/client-core";
import { seatBadges } from "./seatBadges";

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
