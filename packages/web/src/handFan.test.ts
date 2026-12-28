import { describe, expect, it } from "vitest";
import { computeHandFan, type HandFanCard } from "./handFan";
import { tableLayout, type TableFrame } from "./tableLayout";

// 手牌扇形几何纯函数的单测（ticket #30）。期望值按规格手算（牌宽、间距比例、
// 角度上限、抬起量来自 #25 数值表与 #30 的决策），metrics 由 tableLayout 提供
// （它有自己的单测），不用被测函数的输出反推。
// 牌的可见性不用函数自报的汇总量，而是拿 cards 的 left / top / rotateDeg
// 和牌宽牌高独立复算每张牌变换后的四角（参考 opponentFan.test.ts 的
// corners；transform 与 HandRow 的内联样式一致：origin 在牌底中心、先沿牌轴
// 抬起 radius 再转 rotateDeg），再按牌面 HandCardFace 的真实位置量：
//   - 信息栏在牌的左上角，右缘约 0.25 牌宽；
//   - 牌心内容是 0.414 牌宽见方的符号，中心在 0.476 牌高处；
// 相邻牌右压左，第 i+1 张的左缘就是第 i 张在某一高度上的可见右界。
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
    left: handRectOf(frame).left,
    metrics: metricsOf(frame),
    playable: NO_PLAYABLE(count),
  });
}

// 牌心内容的边长（占牌宽）：牌面 HandCardFace.module.css 的牌心符号
// 2.3em 见方、1em = 牌宽 × 0.18 → 0.414（规格 #30：牌心只放一个大号数字或符号）
const GLYPH_RATIO = 0.414;
// 牌心内容中心离牌底边的距离（占牌高）：牌面 face 的上下内边距 0.7em / 0.3em
// （1em = 牌宽 × 0.18 = 牌高 × 0.12），内容竖直居中于约 52% 牌高
const CENTER_MID = 0.476;
// 信息栏右缘离牌左缘的距离（占牌宽）：牌框白边 0.12em ≈ 0.022 + 信息栏左距
// 0.1em ≈ 0.018 + 栏宽 21% ≈ 0.21，右缘约在 0.25 牌宽处。规格 #30 只说
// 「宽约为牌宽的 21% 到 30%」，按牌面真实的右缘收紧到 0.25
const STRIP_RIGHT = 0.25;
// 牌面盒的位置（占牌宽）：牌面在牌框白边（0.12em = 0.0216 牌宽）之内、宽
// 1 − 2×0.0216 = 0.9568 牌宽（HandCardFace.module.css 的 .card / .face）；
// 牌心内容的中心 u（从牌左缘）= 白边 + centerRatio × 牌面盒宽
const FACE_BORDER = 0.12 * 0.18;
const FACE_CONTENT = 1 - 2 * FACE_BORDER;

// 手牌张数容量（#30 决策：按 64% 间距，手机横屏与桌面放得下 12 张、
// 小横屏 11 张；手算 = floor((handMaxW/牌宽 − 1) / 0.64) + 1）
const CAPACITY: Record<string, number> = {
  "844x390": 12,
  "740x360": 11,
  "1280x720": 12,
};

// 只缩小间距时牌心仍完整可见的张数（#30 规格：「只缩小间距时，牌心仍
// 完整可见到 16、15、15 张」——手机横屏 / 小横屏 / 桌面）
const CENTER_VISIBLE_COUNT: Record<string, number> = {
  "844x390": 16,
  "740x360": 15,
  "1280x720": 15,
};

/** 牌上的一个点变换后的容器内坐标：u 从牌左缘、v 从牌底边往上（px），
 *  先沿牌轴抬起 radius 再绕牌底中心转 rotateDeg */
function pointOnCard(
  pose: HandFanCard,
  cardWidth: number,
  u: number,
  v: number,
  radius: number,
): [number, number] {
  const cardHeight = cardWidth * 1.5;
  const pivotX = pose.left + cardWidth / 2;
  const pivotY = pose.top + cardHeight;
  const rad = (pose.rotateDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lifted = -v - radius;
  return [
    pivotX + (u - cardWidth / 2) * cos - lifted * sin,
    pivotY + (u - cardWidth / 2) * sin + lifted * cos,
  ];
}

/** 一张牌变换后的四角（容器内坐标）：左上 / 右上 / 左下 / 右下 */
function corners(
  pose: HandFanCard,
  cardWidth: number,
  radius: number,
): Array<[number, number]> {
  const cardHeight = cardWidth * 1.5;
  return (
    [
      [0, cardHeight],
      [cardWidth, cardHeight],
      [0, 0],
      [cardWidth, 0],
    ] as const
  ).map(([u, v]) => pointOnCard(pose, cardWidth, u, v, radius));
}

/** 第 i 张牌顶部中心的 x（容器内坐标）：信息栏在牌顶，量顶部间距用它 */
function topCenterX(
  fan: ReturnType<typeof computeHandFan>,
  index: number,
  cardWidth: number,
): number {
  return pointOnCard(
    fan.cards[index],
    cardWidth,
    cardWidth / 2,
    cardWidth * 1.5,
    fan.radius,
  )[0];
}

/** 一张牌的左缘在高度 y 处的 x（容器内坐标）：左缘 = 左上角与左下角的连线 */
function leftEdgeXAt(
  pose: HandFanCard,
  cardWidth: number,
  radius: number,
  y: number,
): number {
  const [topLeft, , bottomLeft] = corners(pose, cardWidth, radius);
  const t = (y - topLeft[1]) / (bottomLeft[1] - topLeft[1]);
  return topLeft[0] + t * (bottomLeft[0] - topLeft[0]);
}

/** 第 i 张牌在牌心高度处的露出宽度（px）：过第 i 张牌心中心的水平线上，
 *  第 i+1 张左缘与第 i 张左缘的距离（右边的牌盖左边的牌） */
function exposedWidthAtCenter(
  fan: ReturnType<typeof computeHandFan>,
  index: number,
  cardWidth: number,
): number {
  const cardHeight = cardWidth * 1.5;
  const y = pointOnCard(
    fan.cards[index],
    cardWidth,
    fan.centerRatio * cardWidth,
    CENTER_MID * cardHeight,
    fan.radius,
  )[1];
  return (
    leftEdgeXAt(fan.cards[index + 1], cardWidth, fan.radius, y) -
    leftEdgeXAt(fan.cards[index], cardWidth, fan.radius, y)
  );
}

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
    // （手算例：90×0.64=57.6、78×0.64=49.92、136×0.64=87.04）
    for (const frame of BASE_FRAMES) {
      const cardWidth = metricsOf(frame).handCardW;
      expect(metricsOf(frame).handStepRatio).toBe(0.64);
      const capacity = CAPACITY[`${frame.width}x${frame.height}`];
      for (const count of [5, capacity]) {
        const fan = fanOf(frame, count);
        for (let i = 0; i + 1 < count; i += 1) {
          expect(
            topCenterX(fan, i + 1, cardWidth) - topCenterX(fan, i, cardWidth),
          ).toBeCloseTo(0.64 * cardWidth, 0);
          // 牌心高度处的露出宽度 ≥ 牌心内容宽：牌心不被右边的牌盖住
          expect(
            exposedWidthAtCenter(fan, i, cardWidth),
          ).toBeGreaterThanOrEqual(cardWidth * GLYPH_RATIO);
        }
      }
    }
  });

  it("规格收紧：只缩小间距时牌心仍完整可见到 16 / 15 / 15 张", () => {
    // #30 规格「只缩小间距时，牌心仍完整可见到 16、15、15 张」。顶部间距的
    // 手算期望值 = (handMaxW − 牌宽) / (张数 − 1)：手机横屏 635.84/15 ≈ 42.39、
    // 小横屏 547/14 ≈ 39.07、桌面 964.8/14 ≈ 68.91（#25 数值表的手牌区宽）
    for (const frame of BASE_FRAMES) {
      const metrics = metricsOf(frame);
      const cardWidth = metrics.handCardW;
      const count = CENTER_VISIBLE_COUNT[`${frame.width}x${frame.height}`];
      const fan = fanOf(frame, count);
      const expectedStep = (metrics.handMaxW - cardWidth) / (count - 1);
      for (let i = 0; i + 1 < count; i += 1) {
        expect(
          topCenterX(fan, i + 1, cardWidth) - topCenterX(fan, i, cardWidth),
        ).toBeCloseTo(expectedStep, 0);
        // 每张牌在牌心高度处的露出宽度 ≥ 牌心宽度（牌心完整可见）
        expect(exposedWidthAtCenter(fan, i, cardWidth)).toBeGreaterThanOrEqual(
          cardWidth * GLYPH_RATIO,
        );
      }
    }
  });

  it("25 张时牌不缩小只压紧间距：信息栏完整可见、每张都点得中", () => {
    for (const frame of BASE_FRAMES) {
      const cardWidth = metricsOf(frame).handCardW;
      const fan = fanOf(frame, 25);
      expect(fan.cardWidth).toBeCloseTo(cardWidth);
      for (let i = 0; i + 1 < 25; i += 1) {
        // 相邻牌顶部间距 ≥ 0.25 × 牌宽（信息栏真实右缘）：左上角信息栏完整可见
        const spacing =
          topCenterX(fan, i + 1, cardWidth) - topCenterX(fan, i, cardWidth);
        expect(spacing).toBeGreaterThanOrEqual(cardWidth * STRIP_RIGHT);
        // 每张的露出宽度 > 0：再多的牌也至少露一条边，点得中
        expect(exposedWidthAtCenter(fan, i, cardWidth)).toBeGreaterThan(0);
      }
    }
  });

  it("单张转角不超过 3.5°，扇形总角不超过 42°", () => {
    // 相邻两张 rotateDeg 的差 = 单张转角，首尾两张的差 = 总角
    for (const frame of BASE_FRAMES) {
      for (const count of [2, 5, 12, 25]) {
        const fan = fanOf(frame, count);
        for (let i = 0; i + 1 < count; i += 1) {
          expect(
            fan.cards[i + 1].rotateDeg - fan.cards[i].rotateDeg,
          ).toBeLessThanOrEqual(3.5);
        }
        expect(
          fan.cards[count - 1].rotateDeg - fan.cards[0].rotateDeg,
        ).toBeLessThanOrEqual(42);
      }
    }
    expect(fanOf(PHONE, 1).cards[0].rotateDeg).toBe(0);
  });

  it("端牌不出屏时用满单张转角上限（桌面 5 张总角 = 14°）", () => {
    // 桌面 1280×720：5 张、间距 0.64 时端牌牌心不出牌桌底边，
    // 弯曲程度只受上限约束 → 总角 = 3.5° × 4 = 14°
    const fan = fanOf(DESKTOP, 5);
    expect(fan.cards[4].rotateDeg - fan.cards[0].rotateDeg).toBeCloseTo(14);
  });

  it("两端牌不出手牌区域的左右边界", () => {
    // 端牌四角的 x 全落在手牌区域里（cards 的 left/top 是容器内坐标，
    // 容器横向范围 = [0, hand.width]，手牌区域 = tableLayout 的 layout.hand）
    for (const frame of BASE_FRAMES) {
      const hand = handRectOf(frame);
      for (const count of [2, 5, 12, 25]) {
        const fan = fanOf(frame, count);
        for (const index of [0, count - 1]) {
          for (const [x] of corners(
            fan.cards[index],
            fan.cardWidth,
            fan.radius,
          )) {
            expect(x).toBeGreaterThanOrEqual(-0.01);
            expect(x).toBeLessThanOrEqual(hand.width + 0.01);
          }
        }
      }
    }
  });

  it("端牌的牌心不下沉出牌桌底边", () => {
    // 端牌牌心内容（0.414 牌宽见方、中心在牌面盒的 centerRatio 处 / 0.476
    // 牌高处，即牌面 HandCardFace 的真实位置）变换后的最低角不越过牌桌底边
    for (const frame of BASE_FRAMES) {
      const metrics = metricsOf(frame);
      const cardWidth = metrics.handCardW;
      const cardHeight = cardWidth * 1.5;
      for (const count of [1, 2, 5, 12, 25]) {
        const fan = fanOf(frame, count);
        const glyphCx =
          (FACE_BORDER + fan.centerRatio * FACE_CONTENT) * cardWidth;
        const ends = count === 1 ? [0] : [0, count - 1];
        for (const index of ends) {
          for (const du of [-GLYPH_RATIO / 2, GLYPH_RATIO / 2]) {
            for (const dv of [-GLYPH_RATIO / 2, GLYPH_RATIO / 2]) {
              const [, y] = pointOnCard(
                fan.cards[index],
                cardWidth,
                glyphCx + du * cardWidth,
                CENTER_MID * cardHeight + dv * cardWidth,
                fan.radius,
              );
              expect(metrics.handFanTop + y).toBeLessThanOrEqual(
                frame.height + 0.01,
              );
            }
          }
        }
      }
    }
  });

  it("中间那张牌的底边在牌桌底边下方 handCut × 牌高处（露出牌高的 1 − handCut）", () => {
    // 摆位换算（HandRow 的做法）：容器顶 = metrics.handFanTop（未抬起的牌的
    // 顶边）；不转的牌 translateY(-radius) 沿牌轴上移 radius，变换后底边
    // （牌桌坐标）= 容器顶 + 牌盒 top + 牌高 − radius。期望值从 metrics 手算
    for (const frame of BASE_FRAMES) {
      const metrics = metricsOf(frame);
      const cardHeight = metrics.handCardW * 1.5;
      const expected = metrics.height + metrics.handCut * cardHeight;
      for (const count of [1, 5]) {
        const fan = fanOf(frame, count);
        const middle = fan.cards[(count - 1) / 2]; // 张数为奇数，rotateDeg = 0
        expect(middle.rotateDeg).toBe(0);
        expect(
          metrics.handFanTop + middle.top + cardHeight - fan.radius,
        ).toBeCloseTo(expected);
      }
    }
    // 手算例（844×390，5 张）：容器顶 288.75、牌高 135，底边 = 390 + 0.25 × 135 = 423.75
    const phone = metricsOf(PHONE);
    const phoneFan = fanOf(PHONE, 5);
    expect(
      phone.handFanTop +
        phoneFan.cards[2].top +
        phone.handCardH -
        phoneFan.radius,
    ).toBeCloseTo(423.75);
  });

  it("可出的中间牌抬起后最高点 = layout.hand.top（手牌可见区顶）", () => {
    // 抬起后最高点是中间那张：变换后顶边（牌桌坐标）= 容器顶 + top − radius
    // − handLift。期望值直接取 tableLayout 的 hand.top（它有自己的单测）
    for (const frame of BASE_FRAMES) {
      const metrics = metricsOf(frame);
      const fan = computeHandFan({
        count: 5,
        left: handRectOf(frame).left,
        metrics,
        playable: Array.from({ length: 5 }, () => true),
      });
      const middle = fan.cards[2];
      expect(middle.lift).toBeCloseTo(metrics.handLift);
      expect(
        metrics.handFanTop + middle.top - fan.radius - metrics.handLift,
      ).toBeCloseTo(handRectOf(frame).top);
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
      left: handRectOf(PHONE).left,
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
      left: handRectOf(DESKTOP).left,
      metrics: metricsOf(DESKTOP),
      playable: Array.from({ length: 5 }, () => true),
    });
    for (const card of allUp.cards) {
      expect(card.lift).toBeCloseTo(36);
    }
  });
});
