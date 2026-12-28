// FNV-1a：把字符串散成 32 位无符号整数。头像特征（avatarTraits）与弃牌
// 偏转（discardScatter）都用它从 id 推导确定性的「随机」值——不联网、
// 不加依赖，同一个 id 永远得到同一个结果。

export function hashString(text: string): number {
  let hash = 2166136261;
  for (const ch of text) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
