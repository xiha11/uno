import { describe, expect, it } from "vitest";
import { musicTarget, type MusicTargetInput } from "./musicTarget";

// 「页面状态 → 音乐目标」纯函数（规格 #33 背景音乐一节 / Testing Decisions
// 的「音乐目标」）：断言给定的输入 → 输出「目标音量与淡变时长」的数据。
// 规格给定的七组断言都在这里；压低输入是三态（无 / 压低中 / 压低结束的
// 恢复），因为同一个「目标 1」既可能是普通淡入（1 秒）也可能是压低恢复
// （500 毫秒），只有目标音量区分不开这两者。

/** 便捷入口：对局中、可见、已加载、开关开、无压低，再逐项覆盖 */
function target(overrides: Partial<MusicTargetInput> = {}) {
  return musicTarget({
    page: "match",
    pageVisible: true,
    musicLoaded: true,
    musicEnabled: true,
    duck: "none",
    ...overrides,
  });
}

describe("musicTarget", () => {
  it("对局中、可见、已加载、开关开：目标 1，淡入 1 秒", () => {
    expect(target()).toEqual({ targetVolume: 1, fadeSeconds: 1 });
  });

  it("大厅形态与对局一致：目标 1，淡入 1 秒", () => {
    expect(target({ page: "lobby" })).toEqual({
      targetVolume: 1,
      fadeSeconds: 1,
    });
  });

  it("结算形态：目标 0，淡出 1 秒", () => {
    expect(target({ page: "result" })).toEqual({
      targetVolume: 0,
      fadeSeconds: 1,
    });
  });

  it("页面切到后台：目标 0，立即生效", () => {
    expect(target({ pageVisible: false })).toEqual({
      targetVolume: 0,
      fadeSeconds: 0,
    });
  });

  it("后台优先于压低：压低中切后台也是目标 0、立即", () => {
    expect(target({ pageVisible: false, duck: "ducking" })).toEqual({
      targetVolume: 0,
      fadeSeconds: 0,
    });
  });

  it("压低中：目标约 0.6，60 毫秒压下去", () => {
    expect(target({ duck: "ducking" })).toEqual({
      targetVolume: 0.6,
      fadeSeconds: 0.06,
    });
  });

  it("压低结束：回到目标 1，500 毫秒恢复", () => {
    expect(target({ duck: "recovering" })).toEqual({
      targetVolume: 1,
      fadeSeconds: 0.5,
    });
  });

  it("音乐未加载：目标 0（淡出 1 秒）", () => {
    expect(target({ musicLoaded: false })).toEqual({
      targetVolume: 0,
      fadeSeconds: 1,
    });
  });

  it("音乐开关关闭：目标 0（淡出 1 秒）", () => {
    expect(target({ musicEnabled: false })).toEqual({
      targetVolume: 0,
      fadeSeconds: 1,
    });
  });

  it("还没有房间（不在房间页）：目标 0（淡出 1 秒）", () => {
    expect(target({ page: undefined })).toEqual({
      targetVolume: 0,
      fadeSeconds: 1,
    });
  });

  it("结算页压低中：结算优先，目标 0", () => {
    expect(target({ page: "result", duck: "ducking" })).toEqual({
      targetVolume: 0,
      fadeSeconds: 1,
    });
  });
});
