import { describe, expect, it } from "vitest";
import type { RoomSnapshot } from "@uno/client-core";
import { shouldReconnect } from "@uno/client-core";

// 刷新恢复的判定：这个标签页要不要直接回到房间页（reconnect 由核心层在连接
// 建立时自动发，用的是同一个判定函数——room/credential 是当前标签页持久化的内容）。

function persistedRoom(): RoomSnapshot {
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
    ],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    you: { playerId: "p1" },
  };
}

describe("刷新恢复的判定", () => {
  it("持久化的房间和凭据都在时恢复，直接回房间页", () => {
    expect(
      shouldReconnect({
        room: persistedRoom(),
        credential: "cred-1",
        detached: false,
      }),
    ).toBe(true);
  });

  it("有房间无凭据不恢复（被移出或过期后凭据已清）", () => {
    expect(
      shouldReconnect({
        room: persistedRoom(),
        credential: undefined,
        detached: false,
      }),
    ).toBe(false);
  });

  it("有凭据无房间不恢复（快照还没存过就刷新）", () => {
    expect(
      shouldReconnect({
        room: undefined,
        credential: "cred-1",
        detached: false,
      }),
    ).toBe(false);
  });

  it("主动离开过不恢复", () => {
    expect(
      shouldReconnect({
        room: persistedRoom(),
        credential: "cred-1",
        detached: true,
      }),
    ).toBe(false);
  });
});
