import { describe, expect, it } from "vitest";
import { createClockSync } from "./clockSync.js";
import { createFakeClock } from "./testing.js";

describe("时钟同步", () => {
  it("没收到过服务器时间时，now 等于本地时钟", () => {
    const clock = createFakeClock(1_000_000);
    const sync = createClockSync({ clock });
    expect(sync.now()).toBe(1_000_000);
  });
});
