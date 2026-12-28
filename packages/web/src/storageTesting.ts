import type { PersistentStorageLike } from "./nicknameStorage";

// 测试共享的假 Storage（照 README「测试缝」的 testing.ts 先例）：内存里
// 的键值表，接口与 localStorage 同形；只被 *.test.ts import，不进产品包。

export function createFakeStorage(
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
export function createThrowingStorage(): PersistentStorageLike {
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
