import { describe, expect, it } from "vitest";
import { resolveGameName } from "./config";

describe("resolveGameName", () => {
  it("未配置游戏名时回落为 UNO", () => {
    expect(resolveGameName(undefined)).toBe("UNO");
  });

  it("空字符串配置回落为 UNO", () => {
    expect(resolveGameName("")).toBe("UNO");
  });

  it("纯空白配置回落为 UNO", () => {
    expect(resolveGameName("   ")).toBe("UNO");
  });

  it("非空配置原样返回游戏名", () => {
    expect(resolveGameName("好友对局")).toBe("好友对局");
  });

  it("非空配置去掉首尾空白后返回游戏名", () => {
    expect(resolveGameName("  好友对局  ")).toBe("好友对局");
  });
});
