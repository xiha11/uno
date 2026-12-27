import { describe, expect, it } from "vitest";
import { createClockSync } from "./clockSync.js";
import { createFakeClock } from "./testing.js";

describe("时钟同步", () => {
  it("没收到过服务器时间时，now 等于本地时钟", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    expect(sync.now()).toBe(1_000_000);
  });

  it("本地钟比服务器慢 5 秒时，now 估出服务器时间，剩余时间正确", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    sync.onServerTime(1_005_000); // 本地读数 1_000_000 时服务器是 1_005_000
    clock.advance(2_000);
    expect(sync.now()).toBe(1_007_000);
    expect(sync.remainingMs(1_008_000)).toBe(1_000);
  });

  it("本地钟比服务器快 5 秒时，now 估出服务器时间，剩余时间正确", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    sync.onServerTime(995_000); // 本地读数 1_000_000 时服务器是 995_000
    clock.advance(2_000);
    expect(sync.now()).toBe(997_000);
    expect(sync.remainingMs(998_500)).toBe(1_500);
  });

  it("多次采样后取观测到的最大偏移，途中耽搁的消息不会拉低估计", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    sync.onServerTime(1_005_000); // 偏移 +5000，几乎零延迟的一条
    clock.advance(1_000);
    sync.onServerTime(1_005_200); // 发出时服务器 1_005_200，路上耽搁了 800ms → 偏移只有 +4200
    expect(sync.now()).toBe(1_006_000); // 仍按 +5000 估：1_001_000 + 5000
    clock.advance(4_000);
    expect(sync.now()).toBe(1_010_000);
  });

  it("更好（偏移更大）的样本到来时更新估计", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    sync.onServerTime(1_005_000); // 偏移 +5000
    clock.advance(2_000);
    sync.onServerTime(1_007_500); // 偏移 +5500，这条延迟更小、更准
    expect(sync.now()).toBe(1_007_500); // 1_002_000 + 5500
  });

  it("deadline 为 null（该房间不计时）返回 null", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    expect(sync.remainingMs(null)).toBe(null);
  });

  it("已过期的 deadline 返回 0，不为负", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    sync.onServerTime(1_005_000); // 偏移 +5000
    clock.advance(9_000); // 本地 1_009_000，估出服务器时间 1_014_000
    expect(sync.remainingMs(1_010_000)).toBe(0);
  });
});
