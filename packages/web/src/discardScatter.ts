// 弃牌堆里某张牌的偏转角与位移（issue #25 / ticket #29）：由牌 id 的
// FNV-1a 哈希算出，同一张牌刷新、重连后结果不变，不用随机数（规格「牌堆」节）。
// 原型同款算法（prototypeState.ts 的 hashString + discardScatter）：哈希的三段
// 分别给角度和 x / y 位移，各自归一化到 −1..1 再乘上限。

/** FNV-1a：把字符串散成 32 位无符号整数 */
function hashString(text: string): number {
  let hash = 2166136261;
  for (const ch of text) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** 32 位哈希分成三段，每段归一化成 −1..1 的带符号小数 */
function signedParts(hash: number): [number, number, number] {
  const unit = (value: number): number => (value % 1000) / 1000;
  const signed = (value: number): number => unit(value) * 2 - 1;
  return [
    signed(hash),
    signed(Math.floor(hash / 1000)),
    signed(Math.floor(hash / 1000 / 1000)),
  ];
}

/**
 * 一张弃牌的偏转：角度不超过 maxDeg（度），x / y 位移各不超过 maxShift（px）。
 * 只由牌 id 决定，与打出顺序、视口无关。
 */
export function discardScatter(
  cardId: string,
  maxDeg: number,
  maxShift: number,
): { rotateDeg: number; dx: number; dy: number } {
  const [angle, x, y] = signedParts(hashString(cardId));
  return {
    rotateDeg: angle * maxDeg,
    dx: x * maxShift,
    dy: y * maxShift,
  };
}
