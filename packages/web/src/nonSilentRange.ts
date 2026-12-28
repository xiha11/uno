// 首尾非静音区间（音乐循环点用）：MP3 解码后首尾常带静音（编码预填充 +
// 素材自身的淡入淡出空间），直接拿 buffer.duration 当循环终点会把静音圈进
// 循环——每圈接缝处先闷一下再响。开头扫描与 trimLeadingSilence 同一思路
// （第一个超过阈值的采样），结尾对称地扫一次；阈值由调用方传（复用
// trimLeadingSilence 的 SILENCE_THRESHOLD）。

/** 采样内的非静音区间：start 含、end 不含（除以采样率即秒） */
export interface SilentRange {
  /** 第一个超过阈值的采样下标 */
  start: number;
  /** 最后一个超过阈值的采样下标 + 1 */
  end: number;
}

/**
 * 一段采样 → 首尾非静音区间：开头输出第一个超过阈值的下标（与
 * trimLeadingSilence 一致，「超过」按严格大于算），结尾对称地输出最后一个
 * 超过阈值的下标 + 1。全静音输出 { start: 长度, end: 长度 }（调用方按
 * 无自动循环点处理，回退整段）。开头就有声音 start = 0，结尾有声音
 * end = 采样长度。不修改入参。阈值由调用方传（SILENCE_THRESHOLD）。
 */
export function nonSilentRange(
  samples: Float32Array | ReadonlyArray<number>,
  threshold: number,
): SilentRange {
  let start = 0;
  while (start < samples.length && !(Math.abs(samples[start]) > threshold)) {
    start += 1;
  }
  if (start >= samples.length) {
    return { start: samples.length, end: samples.length };
  }
  let end = samples.length;
  while (end > start && !(Math.abs(samples[end - 1]) > threshold)) {
    end -= 1;
  }
  return { start, end };
}
