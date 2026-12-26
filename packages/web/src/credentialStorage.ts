import type { CredentialStorage } from "@uno/client-core";

// 凭据存储的浏览器实现：sessionStorage，凭据只保存在当前标签页，
// 关掉标签页即消失，换浏览器或新开标签页都算新人。

/** 会话存储的最小接口；浏览器里传 sessionStorage，测试里传内存实现 */
export type SessionStorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

const CREDENTIAL_KEY = "uno.credential";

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
