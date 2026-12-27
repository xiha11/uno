import { describe, expect, it } from "vitest";
import { MAX_PLAYERS } from "./match.js";
import { NOT_ENOUGH_PLAYERS_TEXT, ROOM_FULL_TEXT } from "./constants.js";

// 协议文案常量：服务器下发的错误文案，客户端要显示同一句话。
// 文案里的座位数由 MAX_PLAYERS 生成，座位上限改动时两处自动一致。

describe("房间常量", () => {
  it("房间已满文案里的座位数与 MAX_PLAYERS 一致", () => {
    const match = /最多 (\d+) 个座位/.exec(ROOM_FULL_TEXT);
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBe(MAX_PLAYERS);
  });

  it("开始对局人数不足的文案保持原样", () => {
    expect(NOT_ENOUGH_PLAYERS_TEXT).toBe("至少需要 2 名玩家才能开始");
  });
});
