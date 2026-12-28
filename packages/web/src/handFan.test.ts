import { describe, expect, it } from "vitest";
import { computeHandFan } from "./handFan";
import { tableLayout, type TableFrame } from "./tableLayout";

// 手牌扇形几何纯函数的单测（ticket #30）。期望值按规格手算（牌宽、间距比例、
// 角度上限、抬起量来自 #25 数值表与 #30 的决策），metrics 由 tableLayout 提供
// （它有自己的单测），不用被测函数的输出反推。
// 三个基准视口：手机横屏 844×390、小横屏 740×360、桌面 1280×720。

const PHONE = { width: 844, height: 390 } as const;
const SMALL = { width: 740, height: 360 } as const;
const DESKTOP = { width: 1280, height: 720 } as const;
const BASE_FRAMES = [PHONE, SMALL, DESKTOP] as const;

// 座位数不影响手牌相关的 metrics（只随框尺寸变），对手数固定取 3
function metricsOf(frame: TableFrame) {
  return tableLayout(frame, 3, "forward").metrics;
}

function handRectOf(frame: TableFrame) {
  return tableLayout(frame, 3, "forward").hand;
}

// 不关心可出性时统一传全不可出（抬起量另有一组用例）
const NO_PLAYABLE = (count: number) =>
  Array.from({ length: count }, () => false);

function fanOf(frame: TableFrame, count: number) {
  return computeHandFan({
    count,
    metrics: metricsOf(frame),
    playable: NO_PLAYABLE(count),
  });
}

// 牌心内容宽（占牌宽）：新牌面最大的牌心内容（跳过/反转/万能符号）2.3em 见方，
// 1em = 牌宽 × 0.18 → 0.414（规格 #30：牌心只放一个大号数字或符号）
const CENTER_CONTENT_RATIO = 0.414;
// 信息栏宽的下限（占牌宽）：规格 #30「宽约为牌宽的 21% 到 30%」，按下限守
const STRIP_RATIO = 0.21;
// 手牌张数容量（#30 决策：按 64% 间距，手机横屏与桌面放得下 12 张、小横屏 11 张）
const CAPACITY: Record<string, number> = {
  "844x390": 12,
  "740x360": 11,
  "1280x720": 12,
};

describe("手牌扇形几何", () => {
  it("三个基准视口下 5、12、25 张的牌宽相同（牌不随张数缩放）", () => {
    // #25 数值表的牌宽：手机横屏 90、小横屏 78、桌面 136
    expect(metricsOf(PHONE).handCardW).toBeCloseTo(90);
    expect(metricsOf(SMALL).handCardW).toBeCloseTo(78);
    expect(metricsOf(DESKTOP).handCardW).toBeCloseTo(136);
    for (const frame of BASE_FRAMES) {
      const cardWidth = metricsOf(frame).handCardW;
      for (const count of [5, 12, 25]) {
        expect(fanOf(frame, count).cardWidth).toBeCloseTo(cardWidth);
        expect(fanOf(frame, count).cardHeight).toBeCloseTo(cardWidth * 1.5);
      }
    }
  });

  it("张数不超过容量时顶部间距 = 牌宽 × 0.64，牌心完整可见", () => {
    // 间距比例 0.64（#30 决策）：相邻两张顶部间距 = 0.64 × 牌宽
    for (const frame of BASE_FRAMES) {
      const cardWidth = metricsOf(frame).handCardW;
      const capacity = CAPACITY[`${frame.width}x${frame.height}`];
      for (const count of [5, capacity]) {
        const fan = fanOf(frame, count);
        expect(fan.stepRatio).toBeCloseTo(0.64);
        // 每张露出的宽度（相邻牌的顶部间距）≥ 牌心内容宽：牌心不被右边的牌盖住
        expect(fan.stepRatio * cardWidth).toBeGreaterThanOrEqual(
          cardWidth * CENTER_CONTENT_RATIO,
        );
      }
    }
    // 手算例：90×0.64=57.6、78×0.64=49.92、136×0.64=87.04
    expect(fanOf(PHONE, 12).stepRatio * 90).toBeCloseTo(57.6);
    expect(fanOf(SMALL, 11).stepRatio * 78).toBeCloseTo(49.92);
    expect(fanOf(DESKTOP, 12).stepRatio * 136).toBeCloseTo(87.04);
  });

  it("25 张时牌不缩小只压紧间距：信息栏完整可见、每张都点得中", () => {
    for (const frame of BASE_FRAMES) {
      const cardWidth = metricsOf(frame).handCardW;
      const fan = fanOf(frame, 25);
      expect(fan.cardWidth).toBeCloseTo(cardWidth);
      // 间距已压到 64% 以下（放不下 25 张）
      expect(fan.stepRatio).toBeLessThan(0.64);
      // 相邻牌顶部间距 ≥ 信息栏宽：左上角信息栏完整可见
      expect(fan.stepRatio * cardWidth).toBeGreaterThanOrEqual(
        cardWidth * STRIP_RATIO,
      );
      // 每张的露出宽度 > 0：再多的牌也至少露一条边，点得中
      expect(fan.stepRatio).toBeGreaterThanOrEqual(0.06);
    }
  });

  it("单张转角不超过 3.5°，扇形总角不超过 42°", () => {
    for (const frame of BASE_FRAMES) {
      for (const count of [2, 5, 12, 25]) {
        const fan = fanOf(frame, count);
        expect(fan.stepDeg).toBeLessThanOrEqual(3.5);
        expect(fan.angleDeg).toBeLessThanOrEqual(42);
      }
    }
    expect(fanOf(PHONE, 1).angleDeg).toBe(0);
  });

  it("端牌不出屏时用满单张转角上限（桌面 5 张总角 = 14°）", () => {
    // 桌面 1280×720：5 张、间距 0.64 时端牌牌心不出牌桌底边，
    // 弯曲程度只受上限约束 → 总角 = 3.5° × 4 = 14°
    const fan = fanOf(DESKTOP, 5);
    expect(fan.angleDeg).toBeCloseTo(14);
    expect(fan.stepDeg).toBeCloseTo(3.5);
  });

  it("两端牌不出手牌区域的左右边界", () => {
    for (const frame of BASE_FRAMES) {
      const hand = handRectOf(frame);
      for (const count of [2, 5, 12, 25]) {
        const fan = fanOf(frame, count);
        expect(fan.bboxLeft).toBeGreaterThanOrEqual(hand.left);
        expect(fan.bboxRight).toBeLessThanOrEqual(hand.left + hand.width);
      }
    }
  });

  it("端牌的牌心不下沉出牌桌底边", () => {
    for (const frame of BASE_FRAMES) {
      for (const count of [2, 5, 12, 25]) {
        const fan = fanOf(frame, count);
        expect(fan.endCenterBottom).toBeLessThanOrEqual(frame.height);
      }
    }
    // 单张（无旋转）也成立
    for (const frame of BASE_FRAMES) {
      expect(fanOf(frame, 1).endCenterBottom).toBeLessThanOrEqual(frame.height);
    }
  });

  it("中间那张牌的底边在牌桌底边下方 handCut × 牌高处（露出牌高的 1 − handCut）", () => {
    // 摆位换算（HandRow 的做法）：容器顶边 = 牌桌高 − 牌高 × (1 − handCut)；
    // 不转的牌 translateY(-radius) 沿牌轴上移 radius，变换后底边（牌桌坐标）
    // = 容器顶 + 牌盒 top + 牌高 − radius。期望值从 metrics 手算
    for (const frame of BASE_FRAMES) {
      const metrics = metricsOf(frame);
      const cardHeight = metrics.handCardW * 1.5;
      const fanTop = metrics.height - cardHeight * (1 - metrics.handCut);
      const expected = metrics.height + metrics.handCut * cardHeight;
      for (const count of [1, 5]) {
        const fan = fanOf(frame, count);
        const middle = fan.cards[(count - 1) / 2]; // 张数为奇数，rotateDeg = 0
        expect(middle.rotateDeg).toBe(0);
        expect(fanTop + middle.top + cardHeight - fan.radius).toBeCloseTo(
          expected,
        );
      }
    }
    // 手算例（844×390，5 张）：容器顶 288.75、牌高 135，底边 = 390 + 0.25 × 135 = 423.75
    const phone = metricsOf(PHONE);
    const phoneFanTop = phone.height - phone.handCardH * (1 - phone.handCut);
    const phoneFan = fanOf(PHONE, 5);
    expect(
      phoneFanTop + phoneFan.cards[2].top + phone.handCardH - phoneFan.radius,
    ).toBeCloseTo(423.75);
  });

  it("可出的中间牌抬起后最高点 = layout.hand.top（手牌可见区顶）", () => {
    // 抬起后最高点是中间那张：变换后顶边（牌桌坐标）= 容器顶 + top − radius
    // − handLift。期望值直接取 tableLayout 的 hand.top（它有自己的单测）
    for (const frame of BASE_FRAMES) {
      const metrics = metricsOf(frame);
      const fanTop = metrics.height - metrics.handCardH * (1 - metrics.handCut);
      const fan = computeHandFan({
        count: 5,
        metrics,
        playable: Array.from({ length: 5 }, () => true),
      });
      const middle = fan.cards[2];
      expect(middle.lift).toBeCloseTo(metrics.handLift);
      expect(fanTop + middle.top - fan.radius - metrics.handLift).toBeCloseTo(
        handRectOf(frame).top,
      );
    }
  });

  it("牌心内容的位置在露出段里：取露出段的中点，压紧时守住下限", () => {
    // 间距 0.64（放得下）时牌心内容中心 = 露出段 [0, 0.64] 的中点 = 0.32
    expect(fanOf(PHONE, 12).centerRatio).toBeCloseTo(0.32);
    // 压紧但未触下限时取露出段的中点：小横屏 12 张（超容量 11 张）
    // 间距比例 = 547/858 ≈ 0.6375 → 中点 0.3188
    expect(fanOf(SMALL, 12).centerRatio).toBeCloseTo(547 / 858 / 2);
    // 三个视口 25 张的间距比例半值（0.147–0.148）都低于 0.23 → 守下限
    // （再靠左会盖到左边的牌上）
    expect(fanOf(PHONE, 25).centerRatio).toBeCloseTo(0.23);
    expect(fanOf(DESKTOP, 25).centerRatio).toBeCloseTo(0.23);
  });

  it("可出的牌抬起量 = handLift，不可出的为 0；只有一张可出时只有它抬起", () => {
    // #25 数值表的抬起量：手机横屏 28、小横屏 26、桌面 36
    expect(metricsOf(PHONE).handLift).toBeCloseTo(28);
    expect(metricsOf(SMALL).handLift).toBeCloseTo(26);
    expect(metricsOf(DESKTOP).handLift).toBeCloseTo(36);
    // 12 张里只有第 4 张可出：只有它抬起
    const playable = Array.from({ length: 12 }, () => false);
    playable[3] = true;
    const fan = computeHandFan({
      count: 12,
      metrics: metricsOf(PHONE),
      playable,
    });
    expect(fan.cards[3].lift).toBeCloseTo(28);
    for (const [index, card] of fan.cards.entries()) {
      if (index !== 3) {
        expect(card.lift).toBe(0);
      }
    }
    // 全部可出：每张都抬起
    const allUp = computeHandFan({
      count: 5,
      metrics: metricsOf(DESKTOP),
      playable: Array.from({ length: 5 }, () => true),
    });
    for (const card of allUp.cards) {
      expect(card.lift).toBeCloseTo(36);
    }
  });
});
