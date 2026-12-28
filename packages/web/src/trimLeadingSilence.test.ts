import { describe, expect, it } from "vitest";
import { trimLeadingSilence } from "./trimLeadingSilence";

// 起始静音裁剪（纯函数，播放器加载音效时用）：MP3 有编码预填充、素材自己也常带
// 起始静音，解码后按阈值找第一个有声的采样下标，从那里开始播。
// 「超过」按严格大于算（等于阈值仍算静音）。

describe("起始静音裁剪", () => {
  it("开头就有声音：输出 0", () => {
    expect(trimLeadingSilence([0.5, 0.2, 0.1], 0.001)).toBe(0);
    expect(trimLeadingSilence([-0.4, 0.1], 0.001)).toBe(0);
  });

  it("开头静音：输出第一个超过阈值的采样下标", () => {
    expect(trimLeadingSilence([0, -0.0005, 0.0002, 0.03, 0.1], 0.001)).toBe(3);
    expect(trimLeadingSilence([0, 0, -0.02], 0.001)).toBe(2);
  });

  it("等于阈值仍算静音（超过按严格大于算）", () => {
    expect(trimLeadingSilence([0.001, 0.0011], 0.001)).toBe(1);
  });

  it("全静音：输出采样长度（整段裁掉）", () => {
    expect(trimLeadingSilence([0, 0.0005, -0.0005], 0.001)).toBe(3);
    expect(trimLeadingSilence([], 0.001)).toBe(0);
  });

  it("解码得到的 Float32Array 一样适用", () => {
    const samples = new Float32Array([0, 0.0005, 0.03, 0.1]);
    expect(trimLeadingSilence(samples, 0.001)).toBe(2);
  });

  it("不修改入参", () => {
    const samples = [0, -0.0005, 0.03];
    trimLeadingSilence(samples, 0.001);
    expect(samples).toEqual([0, -0.0005, 0.03]);
  });
});
