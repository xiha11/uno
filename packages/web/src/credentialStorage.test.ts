import { describe, expect, it } from "vitest";
import {
  createSessionCredentialStorage,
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
