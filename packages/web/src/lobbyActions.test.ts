import { describe, expect, it } from "vitest";
import {
  MAX_PLAYERS,
  type RoomSeat,
  type RoomSnapshot,
} from "@uno/client-core";
import { addAiBlocker, startMatchBlocker } from "./lobbyActions";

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

// 建一个 n 个座位的房间（第 1 个是房主阿明，其余是 AI），座位上限按 MAX_PLAYERS。
function fullSnapshot(seatCount: number): RoomSnapshot {
  const seats: RoomSeat[] = Array.from({ length: seatCount }, (_, index) => ({
    playerId: `p${index + 1}`,
    nickname: index === 0 ? "阿明" : `AI${index}`,
    isAi: index !== 0,
    connected: true,
    takeover: false,
  }));
  return { ...lobbySnapshot(), seats };
}

describe("开始对局的可用性", () => {
  it("房主在大厅且满 2 名玩家时可以开始", () => {
    expect(startMatchBlocker(lobbySnapshot())).toBeUndefined();
  });

  it("只有房主一个人时不可开始，原因是人数不足", () => {
    const room = fullSnapshot(1);
    expect(startMatchBlocker(room)).toBe("not_enough_players");
  });

  it("不是房主不可开始，人数不足时也先报不是房主", () => {
    const room = { ...lobbySnapshot(), you: { playerId: "p2" } };
    expect(startMatchBlocker(room)).toBe("not_host");
    const alone = { ...fullSnapshot(1), you: { playerId: "p2" } };
    expect(alone.hostPlayerId).toBe("p1");
    expect(startMatchBlocker(alone)).toBe("not_host");
  });

  it("房间不在大厅状态时不可开始，原因是大厅之外", () => {
    const room = { ...lobbySnapshot(), state: "match" } as RoomSnapshot;
    expect(startMatchBlocker(room)).toBe("not_in_lobby");
  });
});

describe("添加 AI 的可用性", () => {
  it("房主在有空位时可以添加", () => {
    expect(addAiBlocker(lobbySnapshot())).toBeUndefined();
  });

  it("座位满 MAX_PLAYERS 个时不可添加，原因是房间已满", () => {
    const room = fullSnapshot(MAX_PLAYERS);
    expect(addAiBlocker(room)).toBe("room_full");
  });

  it("不是房主不可添加", () => {
    const room = { ...lobbySnapshot(), you: { playerId: "p2" } };
    expect(addAiBlocker(room)).toBe("not_host");
  });
});
