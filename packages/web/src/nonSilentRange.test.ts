import { describe, expect, it } from "vitest";
import { nonSilentRange } from "./nonSilentRange";

// 首尾非静音区间（音乐循环点用）：开头扫描与 trimLeadingSilence 同一思路
// （第一个超过阈值的采样下标），结尾对称地扫一次（最后一个超过阈值的下标
// + 1）。start 含、end 不含，除以采样率即循环起止的秒数。「超过」按严格
// 大于算（等于阈值仍算静音）。

describe("首尾非静音区间", () => {
  it("首尾都有声音：整段（start 0、end 采样长度）", () => {
    expect(nonSilentRange([0.5, 0.2, -0.1], 0.001)).toEqual({
      start: 0,
      end: 3,
    });
  });

  it("开头静音：start 是第一个超过阈值的下标", () => {
    expect(nonSilentRange([0, -0.0005, 0.0002, 0.03, 0.1], 0.001)).toEqual({
      start: 3,
      end: 5,
    });
  });

  it("结尾静音：end 是最后一个超过阈值的下标 + 1", () => {
    expect(nonSilentRange([0.3, 0.02, 0.0004, 0], 0.001)).toEqual({
      start: 0,
      end: 2,
    });
  });

  it("首尾都静音：夹住中间的有声段", () => {
    expect(nonSilentRange([0, 0.0002, -0.05, 0.04, 0.0003, 0], 0.001)).toEqual({
      start: 2,
      end: 4,
    });
  });

  it("等于阈值仍算静音（超过按严格大于算）", () => {
    expect(nonSilentRange([0.001, 0.0011, 0.001], 0.001)).toEqual({
      start: 1,
      end: 2,
    });
  });

  it("全静音：start 与 end 都是采样长度（整段无自动循环点）", () => {
    expect(nonSilentRange([0, 0.0005, -0.0005], 0.001)).toEqual({
      start: 3,
      end: 3,
    });
    expect(nonSilentRange([], 0.001)).toEqual({ start: 0, end: 0 });
  });

  it("解码得到的 Float32Array 一样适用", () => {
    const samples = new Float32Array([0, 0.0005, 0.03, 0.1, 0]);
    expect(nonSilentRange(samples, 0.001)).toEqual({ start: 2, end: 4 });
  });

  it("不修改入参", () => {
    const samples = [0, -0.0005, 0.03, 0];
    nonSilentRange(samples, 0.001);
    expect(samples).toEqual([0, -0.0005, 0.03, 0]);
  });
});
