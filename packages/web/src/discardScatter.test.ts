import { describe, expect, it } from "vitest";
import { discardScatter } from "./discardScatter";

// 弃牌样本：id 格式与 createDeck 一致（red-5-1、wild-3）。
const CARD_IDS = [
  "red-5-1",
  "blue-12-2",
  "green-skip-1",
  "yellow-draw_two-2",
  "wild-3",
  "wild_draw_four-1",
] as const;

describe("弃牌偏转（discardScatter）", () => {
  it("同一牌 id 两次算出的偏转完全相同（刷新、重连后不变）", () => {
    for (const cardId of CARD_IDS) {
      expect(discardScatter(cardId, 20, 4)).toEqual(
        discardScatter(cardId, 20, 4),
      );
    }
  });

  it("偏转角不超过角度上限、位移不超过位移上限", () => {
    for (const cardId of CARD_IDS) {
      for (const [maxDeg, maxShift] of [
        [16, 3],
        [20, 4],
      ] as const) {
        const scatter = discardScatter(cardId, maxDeg, maxShift);
        expect(Math.abs(scatter.rotateDeg)).toBeLessThanOrEqual(maxDeg);
        expect(Math.abs(scatter.dx)).toBeLessThanOrEqual(maxShift);
        expect(Math.abs(scatter.dy)).toBeLessThanOrEqual(maxShift);
      }
    }
  });

  it("不同牌 id 的偏转不全相同（叠在一起能看出错落）", () => {
    const scatters = CARD_IDS.map((cardId) => discardScatter(cardId, 20, 4));
    const distinct = new Set(
      scatters.map((scatter) => JSON.stringify(scatter)),
    );
    expect(distinct.size).toBeGreaterThan(1);
  });

  it("已知牌 id 的偏转钉死字面量（算法被无意改动时这里变红）", () => {
    // 期望值手算自现行算法：FNV-1a("red-5-1") 的三段归一化后乘上限；
    // 浮点用 10 位小数比较，任何一步换算法都会红
    expect(discardScatter("red-5-1", 20, 4)).toEqual({
      rotateDeg: expect.closeTo(7.68, 10),
      dx: expect.closeTo(-2.064, 10),
      dy: expect.closeTo(-3.936, 10),
    });
    expect(discardScatter("wild-3", 20, 4)).toEqual({
      rotateDeg: expect.closeTo(18.12, 10),
      dx: expect.closeTo(-3.864, 10),
      dy: expect.closeTo(0.504, 10),
    });
  });
});
