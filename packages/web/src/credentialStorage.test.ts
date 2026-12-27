import { describe, expect, it } from "vitest";
import type { RoomSnapshot } from "@uno/client-core";
import {
  createSessionCredentialStorage,
  createSessionRoomStorage,
  type SessionStorageLike,
} from "./credentialStorage";

function createFakeStorage(): SessionStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("createSessionCredentialStorage", () => {
  it("写入后能读出", () => {
    const storage = createSessionCredentialStorage(createFakeStorage());
    storage.write("credential-1");
    expect(storage.read()).toBe("credential-1");
  });

  it("再次写入覆盖旧值", () => {
    const storage = createSessionCredentialStorage(createFakeStorage());
    storage.write("credential-1");
    storage.write("credential-2");
    expect(storage.read()).toBe("credential-2");
  });

  it("不存在时读出 undefined", () => {
    const storage = createSessionCredentialStorage(createFakeStorage());
    expect(storage.read()).toBeUndefined();
  });

  it("清除后读出 undefined", () => {
    const storage = createSessionCredentialStorage(createFakeStorage());
    storage.write("credential-1");
    storage.clear();
    expect(storage.read()).toBeUndefined();
  });
});

// 大厅快照样本（只用到持久化往返所需的最小形状）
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
    ],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    you: { playerId: "p1" },
  };
}

describe("createSessionRoomStorage", () => {
  it("写入后能读出同一份快照", () => {
    const storage = createSessionRoomStorage(createFakeStorage());
    storage.write(lobbySnapshot());
    expect(storage.read()).toEqual(lobbySnapshot());
  });

  it("再次写入覆盖旧值", () => {
    const storage = createSessionRoomStorage(createFakeStorage());
    storage.write(lobbySnapshot());
    const next = { ...lobbySnapshot(), roomCode: "ZZZZ" };
    storage.write(next);
    expect(storage.read()?.roomCode).toBe("ZZZZ");
  });

  it("不存在时读出 undefined", () => {
    const storage = createSessionRoomStorage(createFakeStorage());
    expect(storage.read()).toBeUndefined();
  });

  it("清除后读出 undefined", () => {
    const storage = createSessionRoomStorage(createFakeStorage());
    storage.write(lobbySnapshot());
    storage.clear();
    expect(storage.read()).toBeUndefined();
  });

  it("内容损坏（不是 JSON 或缺房间码）时读出 undefined，不抛错", () => {
    const storage = createSessionRoomStorage(createFakeStorage());
    const fake = createFakeStorage();
    const broken = createSessionRoomStorage(fake);
    broken.write(lobbySnapshot());
    // 直接写坏内容再读
    fake.setItem("uno.room", "not-json");
    expect(storage.read()).toBeUndefined();
    fake.setItem("uno.room", '{"foo":1}');
    expect(storage.read()).toBeUndefined();
  });
});
