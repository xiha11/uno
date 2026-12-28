// 起始静音裁剪（纯函数，播放器加载音效时用）：MP3 有 20–60 毫秒的编码预填充、
// 素材自己也常带起始静音，解码后扫描一遍，从第一个有声的采样开始播，
// 避免每声都慢半拍。播放器用的阈值是固定常量（SILENCE_THRESHOLD）。

/** 静音判定阈值（Float32 PCM，满幅 1.0；约 −60dB），固定不调 */
export const SILENCE_THRESHOLD = 0.001;

/**
 * 第一个超过阈值的采样下标：「超过」按严格大于算；开头就有声音输出 0；
 * 全静音输出采样长度（整段裁掉，调用方按无声处理）。不修改入参。
 * 采样可以是解码得到的 Float32Array，也可以是普通数组（测试用）。
 */
export function trimLeadingSilence(
  samples: Float32Array | ReadonlyArray<number>,
  threshold: number,
): number {
  for (let index = 0; index < samples.length; index += 1) {
    if (Math.abs(samples[index]) > threshold) {
      return index;
    }
  }
  return samples.length;
}
