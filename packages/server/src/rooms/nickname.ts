import { NICKNAME_MAX_LENGTH, RANDOM_NICKNAME_PREFIX } from "@uno/shared";
import type { RoomContext } from "./roomTypes.js";

/**
 * 昵称加固（规格没有要求）要剔除的码点区间：C0/C1 控制字符、双向文本控制
 * 与隔离符、零宽字符（含 U+FEFF）。这些字符会原样下发给房间里的所有人，
 * 可以用来搅乱座位名或做视觉欺骗；孤立代理项单独判断（见
 * isStrippedNicknameCodePoint），合法的代理对不受影响。
 */
const NICKNAME_STRIP_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f], // C0 控制字符（含换行、制表符）
  [0x007f, 0x009f], // C1 控制字符（含 DEL）
  [0x202a, 0x202e], // 双向文本控制字符
  [0x2066, 0x2069], // 双向文本隔离符
  [0x200b, 0x200f], // 零宽字符与书写方向标记
  [0xfeff, 0xfeff], // 零宽不换行空格（BOM）
];

function isStrippedNicknameCodePoint(codePoint: number): boolean {
  // for…of 按码点迭代字符串：码点还落在代理对区间，说明这是孤立代理项
  //（合法的代理对会迭代成一个辅助平面码点），整段剔除
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
    return true;
  }
  return NICKNAME_STRIP_RANGES.some(
    ([lo, hi]) => codePoint >= lo && codePoint <= hi,
  );
}

/** 剔除昵称里的控制字符、双向文本控制、零宽字符和孤立代理项 */
function stripNicknameCharacters(nickname: string): string {
  let stripped = "";
  for (const char of nickname) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (!isStrippedNicknameCodePoint(codePoint)) {
      stripped += char;
    }
  }
  return stripped;
}

/** 随机昵称：前缀加 0 到 9999 的四位随机数 */
export function newRandomNickname(ctx: RoomContext): string {
  const number = String(ctx.random.nextInt(10_000)).padStart(4, "0");
  return `${RANDOM_NICKNAME_PREFIX}${number}`;
}

/**
 * 先剔除危险字符，再去掉首尾空白；剔除后为空用随机昵称；长度按剔除后的
 * UTF-16 单元数算，超过 16 个字符视为结构不合法
 */
export function resolveNickname(
  ctx: RoomContext,
  nickname: string | undefined,
): { ok: true; nickname: string } | { ok: false } {
  const trimmed = stripNicknameCharacters(nickname ?? "").trim();
  if (trimmed.length > NICKNAME_MAX_LENGTH) {
    return { ok: false };
  }
  if (trimmed.length === 0) {
    return { ok: true, nickname: newRandomNickname(ctx) };
  }
  return { ok: true, nickname: trimmed };
}
