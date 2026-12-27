import { describe, expect, it } from "vitest";
import { normalizeRoomCode } from "./roomCode";

// 房间码输入规范化：转大写、只保留字符集里的字符（字母数字去掉 0、O、1、I）、最多 4 位。
// 字符集与服务器一致（@uno/shared 的 ROOM_CODE_CHARSET）。

describe("房间码的规范化", () => {
  it("小写转大写", () => {
    expect(normalizeRoomCode("ab2d")).toBe("AB2D");
  });

  it("去掉字符集以外的字符", () => {
    expect(normalizeRoomCode("a b-2d!")).toBe("AB2D");
    expect(normalizeRoomCode("0O1I")).toBe("");
  });

  it("最多保留 4 位", () => {
    expect(normalizeRoomCode("ABCDEFGH")).toBe("ABCD");
    expect(normalizeRoomCode("ab2d9")).toBe("AB2D");
  });

  it("空输入返回空串", () => {
    expect(normalizeRoomCode("")).toBe("");
  });
});
