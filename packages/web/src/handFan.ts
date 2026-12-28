import type { TableLayoutMetrics } from "./tableLayout";

// 手牌弧形几何（ticket #30，照一次性原型分支的 handFan.ts 重写为纯函数）：
// 牌的大小固定（牌宽 = metrics.handCardW，不随张数缩放），只决定扇形的形状：
//   - 相邻两张顶部中心的横向间距 = 牌宽 × metrics.handStepRatio（0.64），
//     保证每张的牌心完整露出；放不进 metrics.handMaxW 时只缩小间距（加大重叠，
//     下限 0.06 保证每张至少露一条边、点得中），牌本身不缩放；
//   - 单张转角 ≤ metrics.handMaxStepDeg（3.5°）、总角 ≤ metrics.handMaxAngleDeg
//     （42°）：相邻两张的夹角 = 间距 / 弧长，张数少时按单张上限摊开成紧凑扇形，
//     张数多时半径变大、扇形自然压平；
//   - 中间牌底边固定伸出牌桌底边 metrics.handCut × 牌高；两端牌沿弧线下沉
//     （矢高 + 倾斜），扇形最弯弯到「端牌的牌心刚好不被牌桌底边裁掉」为止，
//     再弯就减小夹角（半径更大、更平）——二分收半角。
// 坐标系：输入带手牌容器的左界（layout.hand.left），输出的 left / top /
// centerX 全是容器内坐标（原点 = 手牌容器左上角；容器顶边 = metrics.handFanTop、
// 左缘 = layout.hand.left，HandRow 直接摆，不再换算）；
//   transform-origin: 50% 100%，transform: rotate(rotateDeg) translateY(-radius)；
//   可出的牌再沿牌轴抬起 lift（= metrics.handLift），不可出的 lift = 0。
// 容器高度 = areaHeight，底边在牌桌底边下方 handCut × 牌高 + endDrop + lift + 1px。

/** 手牌相关的布局数值（tableLayout.metrics 里手牌的那部分） */
export type HandFanMetrics = Pick<
  TableLayoutMetrics,
  | "height"
  | "handCardW"
  | "handCardH"
  | "handLift"
  | "handCut"
  | "handStepRatio"
  | "handMaxStepDeg"
  | "handMaxAngleDeg"
  | "handMaxW"
  | "handCx"
>;

export interface HandFanInput {
  /** 手牌张数 */
  count: number;
  /** 手牌容器的左缘（牌桌坐标，px）：手牌区域 layout.hand 的 left，
   *  输出的 left / centerX 以它换算成容器内坐标 */
  left: number;
  /** 手牌相关的布局数值（见 HandFanMetrics） */
  metrics: HandFanMetrics;
  /** 按手牌顺序每张是否可出：可出的沿弧线整体抬起 metrics.handLift */
  playable: ReadonlyArray<boolean>;
}

export interface HandFanCard {
  /** 牌盒左上角 x（容器内坐标，px；transform 之前的定位位置） */
  left: number;
  /** 牌盒左上角 y（容器内坐标，px；容器顶边 = metrics.handFanTop） */
  top: number;
  /** 绕牌底中心（transform-origin 50% 100%）的转角（度） */
  rotateDeg: number;
  /** 抬起量（px）：可出 = metrics.handLift，不可出 = 0 */
  lift: number;
}

export interface HandFanLayout {
  /** 牌宽 / 牌高（px），与输入一致 */
  cardWidth: number;
  cardHeight: number;
  /** 圆弧半径（圆心到牌底边，px） */
  radius: number;
  /** 牌心内容中心在牌内的水平位置（占牌宽的比例）：下发给牌面的 CSS 变量 */
  centerRatio: number;
  /** 扇形中心 x（容器内坐标，px） */
  centerX: number;
  /** 手牌容器高度（px，含抬起余量） */
  areaHeight: number;
  /** 圆心 y（相对手牌容器顶，px） */
  pivotY: number;
  /** 每张牌的摆位（按手牌顺序） */
  cards: ReadonlyArray<HandFanCard>;
}

/** 紧凑扇形的半径下限（圆心到牌底边，牌高为单位） */
const TIGHT_RADIUS = 0.55;
/** 牌的宽高比 */
const ASPECT = 2 / 3;
/** 牌心内容（跳过 / 反转 / 万能的符号）的边长（占牌宽）：牌面
 *  HandCardFace.module.css 的牌心符号是 2.3em 见方、font-size = 牌宽 × 0.18
 *  （.card），见方 = 2.3 × 0.18 = 0.414 牌宽。这个比例经 HandRow 的
 *  --uno-hand-glyph-size 按牌宽下发回牌面（.glyph），两边同一来源 */
export const GLYPH_RATIO = 2.3 * 0.18;
/** 牌心内容中心离牌底边的距离（牌高为单位）：牌面 .face 的上下内边距
 *  0.7em / 0.3em（1em = 牌宽 × 0.18 = 牌高 × 0.12）让内容竖直居中在约 52%
 *  牌高，即离牌底边 0.476 牌高。HandCardFace.module.css 改那边时同步这里 */
const CENTER_MID = 0.476;
/** 牌心内容的半边长（牌高为单位）：见方 GLYPH_RATIO 牌宽 = 0.276 牌高 */
const CENTER_HALF = (GLYPH_RATIO * ASPECT) / 2;
/** 牌心内容中心离牌左缘的最小比例（占牌宽）：再靠左 +2 / +4（最宽的内容）就越过
 *  牌的左边缘、盖到左边的牌上 */
const CENTER_X_MIN = 0.23;
/** 牌面内容盒的宽度 / 牌宽（去掉 .card 的 0.12em × 2 白边，0.12em = 0.0216
 *  牌宽）。HandCardFace.module.css 改那边时同步这里 */
const FACE_WIDTH = 0.9568;
/** 间距比例的下限：再多张也至少露出这么宽一条边，点得中 */
const MIN_STEP_RATIO = 0.06;

/** 牌心内容在牌内的水平位置（占牌宽的比例）：露出一段 [0, 间距] 的中点——
 *  不重叠时 50%，重叠太深时守住下限 */
function centerRatioOf(stepRatio: number): number {
  return Math.max(CENTER_X_MIN, Math.min(0.5, stepRatio / 2));
}

/** 算一排弧形手牌（见文件头的规则） */
export function computeHandFan(input: HandFanInput): HandFanLayout {
  const n = Math.max(0, Math.round(input.count));
  const { handCardW: cardWidth, handCardH: cardHeight } = input.metrics;
  // 扇形中心在容器内的 x：手牌区域的中点（metrics.handCx 是牌桌坐标，
  // 减去容器左缘换算）
  const centerX = input.metrics.handCx - input.left;
  const liftOf = (index: number): number =>
    input.playable[index] === true ? input.metrics.handLift : 0;
  if (n === 0 || cardWidth <= 0) {
    return {
      cardWidth,
      cardHeight,
      radius: 0,
      centerRatio: 0.5,
      centerX,
      areaHeight: 0,
      pivotY: 0,
      cards: [],
    };
  }

  /** 第 index 张的牌盒位置（未变换）：全部同位，靠 rotate + translateY 摆开 */
  const cardLeft = centerX - cardWidth / 2;

  if (n === 1) {
    const areaHeight = cardHeight + input.metrics.handLift + 1;
    const radius = TIGHT_RADIUS * cardHeight;
    const pivotY = areaHeight - input.metrics.handLift - 1 + radius;
    return {
      cardWidth,
      cardHeight,
      radius,
      centerRatio: 0.5,
      centerX,
      areaHeight,
      pivotY,
      cards: [
        {
          left: cardLeft,
          top: pivotY - cardHeight,
          rotateDeg: 0,
          lift: liftOf(0),
        },
      ],
    };
  }

  // 相邻间距：固定比例；外接框放不进 handMaxW 时缩小（牌不缩放）
  const stepRatio = Math.max(
    MIN_STEP_RATIO,
    Math.min(
      input.metrics.handStepRatio,
      (input.metrics.handMaxW - cardWidth) / ((n - 1) * cardWidth),
    ),
  );
  const spread = (n - 1) * stepRatio * cardWidth;
  const spreadU = spread / cardHeight;
  const halfMax =
    (Math.min(
      input.metrics.handMaxStepDeg * (n - 1),
      input.metrics.handMaxAngleDeg,
    ) *
      Math.PI) /
    360;
  // 牌心内容偏离牌轴的距离（牌高为单位）：端牌倾斜时它比居中更低
  const centerOff = Math.abs(
    (centerRatioOf(stepRatio) - 0.5) * FACE_WIDTH * ASPECT,
  );

  /** 半角 θ 下的圆弧半径（牌高为单位）：相邻两张顶部间距固定为 spread，θ 越小半径越大 */
  const radiusUAt = (theta: number): number =>
    Math.max(TIGHT_RADIUS, spreadU / (2 * Math.sin(theta)) - 1);
  /** 端牌牌心内容的最低角伸出牌桌底边的距离（牌高为单位）：≤ 0 即牌心完整留在牌桌上 */
  const glyphOverflowU = (theta: number): number =>
    input.metrics.handCut +
    radiusUAt(theta) * (1 - Math.cos(theta)) +
    (CENTER_HALF + centerOff) * Math.sin(theta) -
    (CENTER_MID - CENTER_HALF) * Math.cos(theta);
  // 张数多时按上限的夹角太弯（端牌下沉太多、牌心出屏）：二分收到刚好不出屏
  let half = halfMax;
  if (glyphOverflowU(halfMax) > 0) {
    let low = 0.0001;
    let high = halfMax;
    for (let i = 0; i < 40; i += 1) {
      const mid = (low + high) / 2;
      if (glyphOverflowU(mid) > 0) {
        high = mid;
      } else {
        low = mid;
      }
    }
    half = low;
  }

  const radius = radiusUAt(half) * cardHeight;
  const sag = radius * (1 - Math.cos(half));
  const dip = (cardWidth / 2) * Math.sin(half);
  const endDrop = sag + dip;
  const areaHeight = cardHeight + endDrop + input.metrics.handLift + 1;
  const totalDeg = (half * 360) / Math.PI;
  const stepDeg = totalDeg / (n - 1);
  // 圆心 y（相对容器顶，原型约定）：两端牌的底角最低（矢高 + 倾斜），让它
  // 落在容器底上方 1px（余下的是抬起余量）。牌盒底边贴着它（top = pivotY −
  // 牌高），translateY(-radius) 后中间那张的底边 = 牌桌底边 + handCut × 牌高
  const pivotY =
    areaHeight - input.metrics.handLift - 1 + radius * Math.cos(half) - dip;
  const cards: HandFanCard[] = Array.from({ length: n }, (_, index) => ({
    left: cardLeft,
    top: pivotY - cardHeight,
    rotateDeg: -totalDeg / 2 + index * stepDeg,
    lift: liftOf(index),
  }));
  return {
    cardWidth,
    cardHeight,
    radius,
    centerRatio: centerRatioOf(stepRatio),
    centerX,
    areaHeight,
    pivotY,
    cards,
  };
}
