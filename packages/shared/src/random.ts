// 确定性伪随机数发生器（mulberry32，与 server 测试工具的假随机源同算法）。
// 纯函数式：状态显式传入、显式返回，不引用任何模块级可变量，
// 发生器状态作为对局状态的一部分保存，保证「提交动作」时仍然可复现。

/** 发生器状态：一个 uint32 */
export type RngState = number;

/** 返回 [0, 1) 里的一个均匀小数和新的发生器状态 */
export function nextRandomUnit(state: RngState): {
  state: RngState;
  value: number;
} {
  const next = (state + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state: next, value: ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 };
}

/** 返回 [0, maxExclusive) 里的一个均匀整数和新的发生器状态 */
export function nextRandomInt(
  state: RngState,
  maxExclusive: number,
): { state: RngState; value: number } {
  if (!Number.isInteger(maxExclusive) || maxExclusive < 1) {
    throw new Error(`随机数上界无效：${maxExclusive}`);
  }
  const next = nextRandomUnit(state);
  return { state: next.state, value: Math.floor(next.value * maxExclusive) };
}
