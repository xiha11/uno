// 昵称：默认随机「玩家」加 4 位数字；长度上限和随机前缀定义在 @uno/shared。
import { RANDOM_NICKNAME_PREFIX } from "@uno/client-core";

/** 随机默认昵称；random 返回 0 到 1 之间的数，默认 Math.random */
export function randomNickname(random: () => number = Math.random): string {
  const digits = Math.floor(random() * 10000)
    .toString()
    .padStart(4, "0");
  return `${RANDOM_NICKNAME_PREFIX}${digits}`;
}
