// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 头像的确定性随机特征：同样的玩家 id 永远得到同样的头像（不联网、不加依赖）。
import { hashString } from "./prototypeState";

export interface AvatarTraits {
  hue: number;
  body: 0 | 1 | 2;
  eyes: 1 | 2 | 3;
  mouth: 0 | 1 | 2;
  horns: 0 | 1 | 2;
  spots: ReadonlyArray<readonly [number, number, number]>;
  skin: string;
  hair: string;
  /** idle 动画参数（秒）：呼吸/摆动周期、眨眼周期与起始延迟 */
  breatheDuration: number;
  blinkDuration: number;
  blinkDelay: number;
}

const SKINS = [
  "#f6d3b3",
  "#e8b98e",
  "#d9a066",
  "#c68b59",
  "#8d5a3a",
  "#f1c9a5",
];
const HAIRS = [
  "#1a1c2e",
  "#5d4037",
  "#8d6e63",
  "#212121",
  "#b8860b",
  "#e53935",
];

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
    skin: SKINS[a % SKINS.length],
    hair: HAIRS[b % HAIRS.length],
    breatheDuration: 2.4 + (c % 10) / 8,
    blinkDuration: 2.8 + (d % 13) / 5,
    blinkDelay: (a % 20) / 10,
  };
}
