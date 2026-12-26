// 手牌排序：先按颜色（红、黄、绿、蓝，万能牌和 +4 排最后），
// 同色再按牌面（数字 0 到 9 在前，跳过、反转、+2 在后，顺序固定）；
// 颜色和牌面都相同的保持传入的相对顺序（Array.prototype.sort 是稳定排序）。

import { COLORS, type Card } from "./cards.js";

/** 有色功能牌在数字牌之后的固定顺序：跳过、反转、+2 */
const ACTION_FACE_ORDER: Record<"skip" | "reverse" | "draw_two", number> = {
  skip: 10,
  reverse: 11,
  draw_two: 12,
};

/** 无色牌内部按「万能牌在前、+4 在后」的固定顺序 */
const WILD_FACE_ORDER: Record<"wild" | "wild_draw_four", number> = {
  wild: 100,
  wild_draw_four: 101,
};

/** 一张牌在颜色序列里的位置；无色牌（万能牌和 +4）排在所有颜色之后 */
function colorRank(card: Card): number {
  if (card.kind === "wild" || card.kind === "wild_draw_four") {
    return COLORS.length;
  }
  return COLORS.indexOf(card.color);
}

/**
 * 一张牌在同色组内的牌面序号：数字用 0 到 9，
 * 跳过、反转、+2 依次接在数字后面；万能牌组内万能牌在前、+4 在后。
 */
function faceRank(card: Card): number {
  if (card.kind === "number") {
    return card.value;
  }
  if (card.kind === "wild" || card.kind === "wild_draw_four") {
    return WILD_FACE_ORDER[card.kind];
  }
  return ACTION_FACE_ORDER[card.kind];
}

/** 返回按上述规则排好的新手牌数组，不修改传入的手牌 */
export function sortHand(cards: ReadonlyArray<Card>): Card[] {
  return [...cards].sort(
    (left, right) =>
      colorRank(left) - colorRank(right) || faceRank(left) - faceRank(right),
  );
}
