import { afterEach, describe, expect, it, vi } from "vitest";
import { decodedAudio, loadAudio, type LoadAudioResult } from "./audioContext";

// 下载解码统一入口 loadAudio（音效与音乐共用一份缓存）的可测部分：缓存
// 命中、失败记忆、并发合并、音效的起始静音裁剪。fetch 与 AudioContext 用
// 桩替换（测试跑在 node，没有真实网络与音频设备），期望值用独立的已知
// 采样字面量，不按实现重算。同一文件的桩键各用例不重名（缓存是模块级的）。

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 单声道假缓冲：channel 0 是给定的采样值 */
function fakeBuffer(samples: number[], sampleRate = 100): AudioBuffer {
  const data = new Float32Array(samples);
  return {
    numberOfChannels: 1,
    length: data.length,
    duration: data.length / sampleRate,
    sampleRate,
    getChannelData: (channel: number) =>
      channel === 0 ? data : new Float32Array(0),
  } as unknown as AudioBuffer;
}

/** decodeAudioData 返回固定缓冲、createBuffer 建可写存储的假上下文：
 *  裁静音路径要往新缓冲里拷采样，getChannelData 必须返回真实 Float32Array */
function fakeContext(decoded: AudioBuffer): AudioContext {
  return {
    decodeAudioData: vi.fn(async () => decoded),
    createBuffer: (
      _channels: number,
      length: number,
      sampleRate: number,
    ): AudioBuffer => {
      const data = new Float32Array(length);
      return {
        numberOfChannels: 1,
        length,
        duration: length / sampleRate,
        sampleRate,
        getChannelData: () => data,
      } as unknown as AudioBuffer;
    },
  } as unknown as AudioContext;
}

/** 桩掉全局 fetch：默认 200，返回一个占位 body；返回调用记录供断言 */
function stubFetch(options?: {
  status?: number;
  fail?: boolean;
  decodeFail?: boolean;
}): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => {
    if (options?.fail === true) {
      throw new Error("断网");
    }
    return {
      ok: (options?.status ?? 200) === 200,
      status: options?.status ?? 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** 断言成功并取出缓冲（失败时用例红在断言上，而不是在后面的 undefined 上） */
function bufferOf(result: LoadAudioResult): AudioBuffer {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error("unreachable");
  }
  return result.buffer;
}

describe("loadAudio：下载解码一份缓存（音效与音乐共用）", () => {
  it("首次加载：fetch 该文件、解码，返回缓冲", async () => {
    const decoded = fakeBuffer([0.5]);
    const ctx = fakeContext(decoded);
    const fetchMock = stubFetch();
    const result = await loadAudio(ctx, "t://loadAudio-first.mp3");
    expect(fetchMock).toHaveBeenCalledWith("t://loadAudio-first.mp3");
    expect(result).toEqual({ ok: true, buffer: decoded });
  });

  it("同一文件第二次调用走缓存：不再 fetch、返回同一缓冲", async () => {
    const decoded = fakeBuffer([0.5]);
    const ctx = fakeContext(decoded);
    const fetchMock = stubFetch();
    const first = await loadAudio(ctx, "t://loadAudio-cached.mp3");
    const second = await loadAudio(ctx, "t://loadAudio-cached.mp3");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(bufferOf(second)).toBe(decoded);
  });

  it("并发调用同一文件：合并成一次下载，结果相同", async () => {
    const decoded = fakeBuffer([0.5]);
    const ctx = fakeContext(decoded);
    const fetchMock = stubFetch();
    const [a, b] = await Promise.all([
      loadAudio(ctx, "t://loadAudio-concurrent.mp3"),
      loadAudio(ctx, "t://loadAudio-concurrent.mp3"),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(b).toEqual(a);
    expect(bufferOf(b)).toBe(decoded);
  });

  it("下载缺文件（响应非 2xx）：missing，失败记忆——再调不再 fetch", async () => {
    const ctx = fakeContext(fakeBuffer([0.5]));
    const fetchMock = stubFetch({ status: 404 });
    const result = await loadAudio(ctx, "t://loadAudio-missing.mp3");
    expect(result).toEqual({ ok: false, reason: "missing" });
    await loadAudio(ctx, "t://loadAudio-missing.mp3");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("下载出错：failed，失败记忆——再调不再 fetch", async () => {
    const ctx = fakeContext(fakeBuffer([0.5]));
    const fetchMock = stubFetch({ fail: true });
    const result = await loadAudio(ctx, "t://loadAudio-netfail.mp3");
    expect(result).toEqual({ ok: false, reason: "failed" });
    await loadAudio(ctx, "t://loadAudio-netfail.mp3");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("解码出错：failed，不入缓存", async () => {
    const ctx = {
      decodeAudioData: vi.fn(async () => {
        throw new Error("解码失败");
      }),
    } as unknown as AudioContext;
    stubFetch();
    const result = await loadAudio(ctx, "t://loadAudio-decodefail.mp3");
    expect(result).toEqual({ ok: false, reason: "failed" });
    expect(decodedAudio("t://loadAudio-decodefail.mp3")).toBeUndefined();
  });

  it("音效（裁起始静音）：新缓冲去掉前导静音采样、内容后移", async () => {
    const ctx = fakeContext(fakeBuffer([0, 0, 0.5, 0.25]));
    stubFetch();
    const result = await loadAudio(ctx, "t://loadAudio-trim.mp3", {
      trimLeadingSilence: true,
    });
    const trimmed = bufferOf(result);
    expect(trimmed.length).toBe(2);
    expect(Array.from(trimmed.getChannelData(0))).toEqual([0.5, 0.25]);
  });

  it("音乐（不裁）：解码结果原样入缓存", async () => {
    const decoded = fakeBuffer([0, 0.5, 0]);
    const ctx = fakeContext(decoded);
    stubFetch();
    const result = await loadAudio(ctx, "t://loadAudio-notrim.mp3");
    expect(bufferOf(result)).toBe(decoded);
  });

  it("裁后全静音的音效：按失败记（failed），不入缓存", async () => {
    const ctx = fakeContext(fakeBuffer([0, 0]));
    const fetchMock = stubFetch();
    const result = await loadAudio(ctx, "t://loadAudio-silent.mp3", {
      trimLeadingSilence: true,
    });
    expect(result).toEqual({ ok: false, reason: "failed" });
    expect(decodedAudio("t://loadAudio-silent.mp3")).toBeUndefined();
    await loadAudio(ctx, "t://loadAudio-silent.mp3", {
      trimLeadingSilence: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
