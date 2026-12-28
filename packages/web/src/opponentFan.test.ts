import { describe, expect, it } from "vitest";
import { computeOpponentFan, fanBounds } from "./opponentFan";

// 对手牌背扇几何（ticket #28，照原型分支的 opponentFan）：牌背在一张
// 「根部在下沿」的正方形里排开、各自绕底部中心转开，调用方再把正方形
// 转到座位所在的那条边。张数多时角度封顶，自然压紧只露边。

/** 手机横屏（844×390）的牌背宽：高 = 宽 × 1.5 = 33px */
const PHONE_BACK_W = 22;

/** 一张牌背四角在正方形里的位置：按「先沿牌身抬起 radius 再转 rotateDeg」
 *  独立复算（transform-origin 在牌背底部中心，y 向下为正） */
function corners(
  card: { left: number; top: number; rotateDeg: number },
  backWidth: number,
  radius: number,
): Array<[number, number]> {
  const backHeight = backWidth * 1.5;
  const pivotX = card.left + backWidth / 2;
  const pivotY = card.top + backHeight;
  const rad = (card.rotateDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const local: ReadonlyArray<readonly [number, number]> = [
    [-backWidth / 2, -backHeight],
    [backWidth / 2, -backHeight],
    [-backWidth / 2, 0],
    [backWidth / 2, 0],
  ];
  return local.map(([dx, dy]) => {
    const lifted = dy - radius;
    return [pivotX + dx * cos - lifted * sin, pivotY + dx * sin + lifted * cos];
  });
}

describe("对手牌背扇的几何", () => {
  it("牌背张数等于输入（0 张为空扇，不封顶）", () => {
    expect(computeOpponentFan(0, PHONE_BACK_W).cards).toHaveLength(0);
    expect(computeOpponentFan(1, PHONE_BACK_W).cards).toHaveLength(1);
    expect(computeOpponentFan(5, PHONE_BACK_W).cards).toHaveLength(5);
    expect(computeOpponentFan(25, PHONE_BACK_W).cards).toHaveLength(25);
    // 张数 = 手牌数，不设上限（角度上限已保证压紧）
    expect(computeOpponentFan(40, PHONE_BACK_W).cards).toHaveLength(40);
  });

  it("每张牌背都落在扇的区域上界里：伸出 ≤ fanBounds.reach，到中线 ≤ fanBounds.halfSpan", () => {
    // fanBounds 是预留牌背区用的区域上界（角度上限 20° 时取到，张数 ≥4
    // 就到顶）：半宽 = 11·cos20° + (33 + 0.55×33)·sin20° ≈ 27.8；伸出 =
    // 枢轴落差 1 − 18.15·cos20° + 11·sin20°，加顶角翘高 hypot(11, 51.15)
    // ≈ 40.0（转角居中的牌背外顶角比端牌更高）
    const bound = fanBounds(PHONE_BACK_W);
    expect(bound.reach).toBeCloseTo(40.0, 1);
    expect(bound.halfSpan).toBeCloseTo(27.8, 1);
    const fan = computeOpponentFan(8, PHONE_BACK_W);
    for (const card of fan.cards) {
      for (const [x, y] of corners(card, PHONE_BACK_W, fan.radius)) {
        expect(x).toBeGreaterThanOrEqual(-0.01);
        expect(x).toBeLessThanOrEqual(fan.size + 0.01);
        expect(y).toBeGreaterThanOrEqual(-0.01);
        expect(y).toBeLessThanOrEqual(fan.size + 0.01);
        // 牌背不伸出预留区（tableLayout 的 backs 按 fanBounds 算）
        expect(fan.size - y).toBeLessThanOrEqual(bound.reach + 0.01);
        expect(Math.abs(x - fan.size / 2)).toBeLessThanOrEqual(
          bound.halfSpan + 0.01,
        );
      }
    }
  });

  it("扇的根部收在靠座位块的一侧：有牌背贴着正方形根部那条边", () => {
    const fan = computeOpponentFan(5, PHONE_BACK_W);
    const lowestY = Math.max(
      ...fan.cards.flatMap((card) =>
        corners(card, PHONE_BACK_W, fan.radius).map(([, y]) => y),
      ),
    );
    expect(fan.size - lowestY).toBeLessThanOrEqual(2);
  });

  it("张数多时压紧：相邻角度有上限，不随张数无限增大", () => {
    const small = computeOpponentFan(3, PHONE_BACK_W);
    const large = computeOpponentFan(25, PHONE_BACK_W);
    // 3 张：相邻错开 7°，总半角 14°
    expect(small.cards.map((card) => card.rotateDeg)).toEqual([-14, 0, 14]);
    // 25 张：总角度封顶在 ±20°，相邻角距远小于 7°
    for (const card of large.cards) {
      expect(Math.abs(card.rotateDeg)).toBeLessThanOrEqual(20);
    }
    const stepOf = (fan: ReturnType<typeof computeOpponentFan>): number =>
      Math.abs(fan.cards[1].rotateDeg - fan.cards[0].rotateDeg);
    expect(stepOf(large)).toBeLessThan(stepOf(small));
  });

  it("单张时居中、不转", () => {
    const fan = computeOpponentFan(1, PHONE_BACK_W);
    const card = fan.cards[0];
    expect(card.rotateDeg).toBe(0);
    expect(card.left + PHONE_BACK_W / 2).toBeCloseTo(fan.size / 2, 6);
  });
});
