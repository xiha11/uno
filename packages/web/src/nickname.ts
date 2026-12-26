// 昵称：默认随机「玩家」加 4 位数字，最长 16 个字符（与服务器的 NICKNAME_MAX_LENGTH 一致）。

export const NICKNAME_MAX_LENGTH = 16;

const RANDOM_NICKNAME_PREFIX = "玩家";

/** 随机默认昵称；random 返回 0 到 1 之间的数，默认 Math.random */
export function randomNickname(random: () => number = Math.random): string {
  const digits = Math.floor(random() * 10000)
    .toString()
    .padStart(4, "0");
  return `${RANDOM_NICKNAME_PREFIX}${digits}`;
}
