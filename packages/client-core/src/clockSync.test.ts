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
});
