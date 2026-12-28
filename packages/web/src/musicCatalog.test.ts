import { describe, expect, it } from "vitest";
import {
  createLoopSource,
  resolveLoopEnd,
  type MusicTrack,
} from "./musicCatalog";

// 循环点的「0 = 自动」哨兵与建循环源只写一份（音乐播放器与试听路由共用）：
// resolveLoopEnd / createLoopSource。AudioBuffer 与 AudioBufferSourceNode 用
// 桩替换（测试跑在 node，没有 WebAudio），期望值用独立已知的采样与秒数
// 字面量，不按实现重算。

const SAMPLE_RATE = 100;

/** 单声道假缓冲：channel 0 是给定采样；duration = 采样数 / 采样率 */
function fakeBuffer(samples: number[]): AudioBuffer {
  const data = new Float32Array(samples);
  return {
    numberOfChannels: 1,
    length: data.length,
    duration: data.length / SAMPLE_RATE,
    sampleRate: SAMPLE_RATE,
    getChannelData: (channel: number) =>
      channel === 0 ? data : new Float32Array(0),
  } as unknown as AudioBuffer;
}

describe("resolveLoopEnd：表值非 0 覆盖，0 = 实测非静音末尾", () => {
  it("表值非 0：直接用表值，不看缓冲内容", () => {
    const buffer = fakeBuffer([0.5, 0, 0]);
    expect(resolveLoopEnd({ loopEnd: 12.5 }, buffer)).toBe(12.5);
  });

  it("表值 0：最后一个非静音采样之后（不把尾部编码静音圈进循环）", () => {
    // 0.5 与 0.2 有声，末尾两个静音采样：end = 2 采样 = 0.02 秒
    const buffer = fakeBuffer([0.5, 0.2, 0, 0]);
    expect(resolveLoopEnd({ loopEnd: 0 }, buffer)).toBe(0.02);
  });

  it("表值 0 且整段静音：回退整段时长", () => {
    const buffer = fakeBuffer([0, 0, 0]);
    expect(resolveLoopEnd({ loopEnd: 0 }, buffer)).toBe(0.03);
  });
});

describe("createLoopSource：建循环源只写一份", () => {
  /** 记录属性赋值与调用的假源（start / connect 由调用方做，这里只记录） */
  function fakeSourceNode(): {
    node: AudioBufferSourceNode;
    starts: unknown[][];
    connects: unknown[];
  } {
    const starts: unknown[][] = [];
    const connects: unknown[] = [];
    const node = {
      buffer: undefined,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      start: (...args: unknown[]) => {
        starts.push(args);
      },
      connect: (dest: unknown) => {
        connects.push(dest);
      },
    } as unknown as AudioBufferSourceNode;
    return { node, starts, connects };
  }

  function trackOf(loopStart: number, loopEnd: number): MusicTrack {
    return { file: "/sounds/music/t.mp3", title: "T", loopStart, loopEnd };
  }

  it("表值循环点：loop = true，起点终点用表值，缓冲挂上", () => {
    const buffer = fakeBuffer([0.5]);
    const { node, starts, connects } = fakeSourceNode();
    const source = createLoopSource(
      { createBufferSource: () => node } as unknown as AudioContext,
      buffer,
      trackOf(1.5, 12.5),
    );
    expect(source.buffer).toBe(buffer);
    expect(source.loop).toBe(true);
    expect(source.loopStart).toBe(1.5);
    expect(source.loopEnd).toBe(12.5);
    // 连输出口与起播由调用方做（音乐播放器接音乐增益线、试听页接主增益线）
    expect(starts.length).toBe(0);
    expect(connects.length).toBe(0);
  });

  it("表值 0：起点终点都按实测非静音区间（首尾编码静音不圈进循环）", () => {
    // 开头 1 个、末尾 2 个静音采样：起点 0.01 秒、终点 0.03 秒
    const buffer = fakeBuffer([0, 0.4, 0.3, 0, 0]);
    const { node } = fakeSourceNode();
    const source = createLoopSource(
      { createBufferSource: () => node } as unknown as AudioContext,
      buffer,
      trackOf(0, 0),
    );
    expect(source.loopStart).toBeCloseTo(0.01, 10);
    expect(source.loopEnd).toBeCloseTo(0.03, 10);
  });

  it("起点给表值、终点 0：起点用表值、终点自动", () => {
    const buffer = fakeBuffer([0.5, 0.3, 0]);
    const { node } = fakeSourceNode();
    const source = createLoopSource(
      { createBufferSource: () => node } as unknown as AudioContext,
      buffer,
      trackOf(2, 0),
    );
    expect(source.loopStart).toBe(2);
    expect(source.loopEnd).toBeCloseTo(0.02, 10);
  });

  it("整段静音：起点回 0、终点回整段时长", () => {
    const buffer = fakeBuffer([0, 0]);
    const { node } = fakeSourceNode();
    const source = createLoopSource(
      { createBufferSource: () => node } as unknown as AudioContext,
      buffer,
      trackOf(0, 0),
    );
    expect(source.loopStart).toBe(0);
    expect(source.loopEnd).toBe(0.02);
  });
});
