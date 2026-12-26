import { randomBytes } from "node:crypto";

// 随机源：服务器里唯一的不确定性来源，像 clock 一样通过选项注入。
// 房间码、凭据、随机昵称都从这里取数；生产用 Node 的加密随机数，
// 测试注入确定性的实现（testing.ts 的 createFakeRandomSource）。

/** 随机源：均匀取整数的最小接口 */
export interface RandomSource {
  /**
   * 均匀返回 [0, maxExclusive) 里的一个整数。
   * maxExclusive 必须是 1 到 2^48 之间的整数，否则抛错。
   */
  nextInt(maxExclusive: number): number;
}

/** 接口用 Number 精确表示的幂上限：2^48 已远超任何调用方的取值空间 */
const MAX_SUPPORTED_EXCLUSIVE = 2 ** 48;

export const realRandomSource: RandomSource = {
  nextInt(maxExclusive) {
    if (
      !Number.isInteger(maxExclusive) ||
      maxExclusive < 1 ||
      maxExclusive > MAX_SUPPORTED_EXCLUSIVE
    ) {
      throw new Error(`随机源上界无效：${maxExclusive}`);
    }
    // 取能覆盖上界的最少字节数，再用拒绝采样：避免对字节取模造成的偏差
    let byteLength = 1;
    while (256 ** byteLength < maxExclusive) {
      byteLength += 1;
    }
    const limit = Math.floor(256 ** byteLength / maxExclusive) * maxExclusive;
    for (;;) {
      let value = 0;
      for (const byte of randomBytes(byteLength)) {
        value = value * 256 + byte;
      }
      if (value < limit) {
        return value % maxExclusive;
      }
    }
  },
};
