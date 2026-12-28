import { describe, expect, it } from "vitest";
import type { PersistentStorageLike } from "./nicknameStorage";
import {
  readStoredMusicEnabled,
  readStoredSoundEffectEnabled,
  storeMusicEnabled,
  storeSoundEffectEnabled,
} from "./soundSettingsStorage";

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

describe("记住的开关状态", () => {
  it("两个键各存各的：写过之后能读出", () => {
    const storage = createFakeStorage();
    storeMusicEnabled(storage, false);
    storeSoundEffectEnabled(storage, false);
    expect(readStoredMusicEnabled(storage)).toBe(false);
    expect(readStoredSoundEffectEnabled(storage)).toBe(false);
  });

  it("互不影响：只改音效，音乐还是原值", () => {
    const storage = createFakeStorage();
    storeMusicEnabled(storage, false);
    storeSoundEffectEnabled(storage, false);
    storeSoundEffectEnabled(storage, true);
    expect(readStoredMusicEnabled(storage)).toBe(false);
    expect(readStoredSoundEffectEnabled(storage)).toBe(true);
  });

  it("存的是字符串 true/false（localStorage 只存字符串）", () => {
    const storage = createFakeStorage();
    storeMusicEnabled(storage, true);
    expect(storage.getItem("uno.musicEnabled")).toBe("true");
    storeMusicEnabled(storage, false);
    expect(storage.getItem("uno.musicEnabled")).toBe("false");
    storeSoundEffectEnabled(storage, false);
    expect(storage.getItem("uno.soundEffectEnabled")).toBe("false");
  });
});

describe("没有记录或数据损坏时回默认值（都为开）", () => {
  it("没有任何记录：两个开关都读出 true", () => {
    const storage = createFakeStorage();
    expect(readStoredMusicEnabled(storage)).toBe(true);
    expect(readStoredSoundEffectEnabled(storage)).toBe(true);
  });

  it("坏数据（既不是 true 也不是 false）回默认 true", () => {
    for (const bad of ["yes", "1", "0", "", "TRUE", "false "]) {
      expect(
        readStoredMusicEnabled(createFakeStorage({ "uno.musicEnabled": bad })),
      ).toBe(true);
      expect(
        readStoredSoundEffectEnabled(
          createFakeStorage({ "uno.soundEffectEnabled": bad }),
        ),
      ).toBe(true);
    }
  });

  it("存储抛异常时读出默认 true，不抛错", () => {
    expect(readStoredMusicEnabled(createThrowingStorage())).toBe(true);
    expect(readStoredSoundEffectEnabled(createThrowingStorage())).toBe(true);
  });

  it("存储抛异常时写入静默退回、不抛错", () => {
    const storage = createThrowingStorage();
    expect(() => storeMusicEnabled(storage, false)).not.toThrow();
    expect(() => storeSoundEffectEnabled(storage, false)).not.toThrow();
  });
});
