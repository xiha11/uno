import { describe, expect, it } from "vitest";
import type { RoomSnapshot } from "@uno/client-core";
import {
  initialNickname,
  nicknameToRemember,
  readStoredNickname,
  storeNickname,
  type PersistentStorageLike,
} from "./nicknameStorage";

function createFakeStorage(
  entries: Record<string, string> = {},
): PersistentStorageLike {
  const map = new Map<string, string>(Object.entries(entries));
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

// 存储不可用（被禁用等）时浏览器会抛异常：读写全部抛
function createThrowingStorage(): PersistentStorageLike {
  return {
    getItem: () => {
      throw new Error("storage disabled");
    },
    setItem: () => {
      throw new Error("storage disabled");
    },
    removeItem: () => {
      throw new Error("storage disabled");
    },
  };
}

// 大厅快照样本：我在 p2，房主是真人 p1，另有 1 个 AI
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
      {
        playerId: "p3",
        nickname: "AI 小绿",
        isAi: true,
        connected: true,
        takeover: false,
      },
    ],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    you: { playerId: "p2" },
  };
}

describe("记住的昵称", () => {
  it("写过之后能读出（有记录时预填它）", () => {
    const storage = createFakeStorage();
    storeNickname(storage, "阿明");
    expect(readStoredNickname(storage)).toBe("阿明");
  });

  it("没有记录时读出 undefined", () => {
    expect(readStoredNickname(createFakeStorage())).toBeUndefined();
  });

  it("空字符串不算记录", () => {
    const storage = createFakeStorage({ "uno.nickname": "" });
    expect(readStoredNickname(storage)).toBeUndefined();
  });
});

describe("输入框的初始昵称", () => {
  it("有记录时用记住的昵称，不用随机昵称", () => {
    const storage = createFakeStorage({ "uno.nickname": "阿明" });
    expect(initialNickname(storage, () => 0.5)).toBe("阿明");
  });

  it("没有记录时用随机昵称（「玩家」加 4 位数字）", () => {
    // random()=0.5 → floor(0.5 × 10000) = 5000 → 「玩家5000」
    expect(initialNickname(createFakeStorage(), () => 0.5)).toBe("玩家5000");
  });

  it("存储抛异常时静默退回随机昵称，不抛错", () => {
    expect(initialNickname(createThrowingStorage(), () => 0.5)).toBe(
      "玩家5000",
    );
  });
});

describe("进入房间后记住的昵称", () => {
  it("记住快照里我自己的座位上的昵称", () => {
    expect(nicknameToRemember(lobbySnapshot())).toBe("小蓝");
  });

  it("快照里找不到自己时不记住", () => {
    const snapshot = lobbySnapshot();
    const missingMe: RoomSnapshot = { ...snapshot, you: { playerId: "p9" } };
    expect(nicknameToRemember(missingMe)).toBeUndefined();
  });

  it("自己的座位昵称是空字符串时不记住", () => {
    const snapshot = lobbySnapshot();
    const emptyMe: RoomSnapshot = {
      ...snapshot,
      seats: snapshot.seats.map((seat) =>
        seat.playerId === "p2" ? { ...seat, nickname: "" } : seat,
      ),
    };
    expect(nicknameToRemember(emptyMe)).toBeUndefined();
  });

  it("存储抛异常时写入静默退回、不抛错，不影响进入房间", () => {
    expect(() => storeNickname(createThrowingStorage(), "小蓝")).not.toThrow();
  });
});
