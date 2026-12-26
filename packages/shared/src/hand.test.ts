import { describe, expect, it } from "vitest";
import type { Card } from "./cards.js";
import { sortHand } from "./hand.js";

// 手写的基准样例：id 与 cards.ts 的「颜色-牌面-序号」格式一致
const unorderedHand: Card[] = [
  { id: "green-skip-1", kind: "skip", color: "green" },
  { id: "red-7-1", kind: "number", color: "red", value: 7 },
  { id: "wild_draw_four-2", kind: "wild_draw_four" },
  { id: "yellow-0-1", kind: "number", color: "yellow", value: 0 },
  { id: "red-7-2", kind: "number", color: "red", value: 7 },
  { id: "wild-1", kind: "wild" },
  { id: "blue-draw_two-2", kind: "draw_two", color: "blue" },
  { id: "green-9-1", kind: "number", color: "green", value: 9 },
  { id: "red-reverse-1", kind: "reverse", color: "red" },
  { id: "yellow-3-1", kind: "number", color: "yellow", value: 3 },
  { id: "blue-skip-2", kind: "skip", color: "blue" },
  { id: "wild-3", kind: "wild" },
];

// 按规则手工排出的期望顺序：红黄绿蓝在前、万能牌最后；
// 同色数字 0 到 9 在前、跳过反转+2 在后；同色同面保持传入的相对顺序
const expectedOrder = [
  "red-7-1",
  "red-7-2",
  "red-reverse-1",
  "yellow-0-1",
  "yellow-3-1",
  "green-9-1",
  "green-skip-1",
  "blue-skip-2",
  "blue-draw_two-2",
  "wild-1",
  "wild-3",
  "wild_draw_four-2",
];

describe("手牌排序", () => {
  it("按颜色再按牌面排序，万能牌排最后，同面的保持传入相对顺序", () => {
    expect(sortHand(unorderedHand).map((card) => card.id)).toEqual(
      expectedOrder,
    );
  });

  it("返回新数组，不改入参", () => {
    const hand = [...unorderedHand];
    const snapshot = [...hand];
    const sorted = sortHand(hand);
    expect(hand).toEqual(snapshot);
    expect(sorted).not.toBe(hand);
    // 单样本里带上同面的两张牌：一旦排序改写了入参顺序，这里就会变样
    expect(hand.map((card) => card.id)).toEqual(
      snapshot.map((card) => card.id),
    );
  });

  it("空手牌返回空数组", () => {
    expect(sortHand([])).toEqual([]);
  });
});
