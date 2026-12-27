import { describe, expect, it } from "vitest";
import type { RoomSnapshot } from "@uno/client-core";
import { canRemoveSeat } from "./seatActions";

// 大厅快照样本：字段值与 client-core 的测试一致（阿明是房主，小蓝后加入）。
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

describe("移出按钮的显示", () => {
  it("房主对其他人的座位显示移出按钮", () => {
    const room = lobbySnapshot();
    expect(canRemoveSeat(room, room.seats[1])).toBe(true);
  });

  it("房主不对自己的座位显示", () => {
    const room = lobbySnapshot();
    expect(canRemoveSeat(room, room.seats[0])).toBe(false);
  });

  it("非房主对任何座位都不显示", () => {
    const room = { ...lobbySnapshot(), you: { playerId: "p2" } };
    expect(canRemoveSeat(room, room.seats[0])).toBe(false);
    expect(canRemoveSeat(room, room.seats[1])).toBe(false);
  });
});
