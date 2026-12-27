import type {
  CredentialStorage,
  RoomSnapshot,
  RoomStorage,
} from "@uno/client-core";

// 凭据与房间状态存储的浏览器实现：sessionStorage，都只保存在当前标签页，
// 关掉标签页即消失，换浏览器或新开标签页都算新人。

/** 会话存储的最小接口；浏览器里传 sessionStorage，测试里传内存实现 */
export type SessionStorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

const CREDENTIAL_KEY = "uno.credential";
const ROOM_KEY = "uno.room";

export function createSessionCredentialStorage(
  storage: SessionStorageLike,
): CredentialStorage {
  return {
    read() {
      const value = storage.getItem(CREDENTIAL_KEY);
      return value === null ? undefined : value;
    },
    write(value) {
      storage.setItem(CREDENTIAL_KEY, value);
    },
    clear() {
      storage.removeItem(CREDENTIAL_KEY);
    },
  };
}

export function createSessionRoomStorage(
  storage: SessionStorageLike,
): RoomStorage {
  return {
    read() {
      const text = storage.getItem(ROOM_KEY);
      if (text === null) {
        return undefined;
      }
      try {
        // 只做最小结构检查（有房间码的 JSON 对象），内容以服务器快照为准
        const value: unknown = JSON.parse(text);
        if (
          typeof value === "object" &&
          value !== null &&
          typeof (value as { roomCode?: unknown }).roomCode === "string"
        ) {
          return value as RoomSnapshot;
        }
        return undefined;
      } catch {
        return undefined;
      }
    },
    write(room) {
      storage.setItem(ROOM_KEY, JSON.stringify(room));
    },
    clear() {
      storage.removeItem(ROOM_KEY);
    },
  };
}
