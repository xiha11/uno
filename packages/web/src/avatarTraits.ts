// 头像的确定性随机特征（ticket #28，照原型分支的 avatarTraits.ts 重写；
// 文件用原型原名——组件文件叫 Avatar.tsx，Windows 等大小写不敏感的
// 文件系统上 avatar.ts 会和它撞名）：
// 同一个玩家 id 永远得到同一组特征（FNV-1a 散列，不联网、不加依赖），
// 不同 id 的特征组合不同（GLOSSARY「头像」：默认按玩家随机生成、不提供更换）。
// 只保留小怪兽画法（Avatar.tsx）用得到的特征；待机动效（呼吸、眨眼）的
// 周期与相位也由 id 推导，Avatar.module.css 按这三个值下发 CSS 变量。

export interface AvatarTraits {
  /** 色相（0–359）：身体与明暗配色 */
  hue: number;
  /** 身体形状 0–2 */
  body: 0 | 1 | 2;
  /** 眼睛数 1–3 */
  eyes: 1 | 2 | 3;
  /** 嘴形 0–2 */
  mouth: 0 | 1 | 2;
  /** 角 0–2（0 = 无角） */
  horns: 0 | 1 | 2;
  /** 斑点 [x, y, 半径][]（64×64 视图框坐标） */
  spots: ReadonlyArray<readonly [number, number, number]>;
  /** 呼吸周期（秒） */
  breatheDuration: number;
  /** 眨眼周期（秒） */
  blinkDuration: number;
  /** 眨眼起始延迟（秒） */
  blinkDelay: number;
}

/** FNV-1a：把玩家 id 散成 32 位无符号整数 */
function hashString(text: string): number {
  let hash = 2166136261;
  for (const ch of text) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function avatarTraits(playerId: string): AvatarTraits {
  const h = hashString(playerId);
  const a = h & 255;
  const b = (h >>> 8) & 255;
  const c = (h >>> 16) & 255;
  const d = (h >>> 24) & 255;
  const spotCount = a % 3;
  const spots: ReadonlyArray<readonly [number, number, number]> = Array.from(
    { length: spotCount },
    (_, index): readonly [number, number, number] => [
      14 + ((b >> (index * 2)) % 36),
      40 + ((c >> index) % 10),
      2 + ((d >> (index * 2)) % 2),
    ],
  );
  return {
    hue: (h * 47) % 360,
    body: (a % 3) as 0 | 1 | 2,
    eyes: (b % 7 < 4 ? 1 : b % 2 === 0 ? 2 : 3) as 1 | 2 | 3,
    mouth: (c % 3) as 0 | 1 | 2,
    horns: (d % 3) as 0 | 1 | 2,
    spots,
    breatheDuration: 2.4 + (c % 10) / 8,
    blinkDuration: 2.8 + (d % 13) / 5,
    blinkDelay: (a % 20) / 10,
  };
}
