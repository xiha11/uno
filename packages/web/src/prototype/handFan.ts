// 原型（一次性代码，不进 main）：变体 A 专用的手牌弧形几何（纯函数）。
// 与 fanGeometry.ts 的 computeFan 同构（牌沿圆弧排布、各自旋转成扇形），只给 A 用；
// fanGeometry.ts 不动，B/C 不受影响。牌的大小固定（牌宽是视口常量，见 layoutMetrics.ts），
// 不随张数缩放；这里只决定扇形的形状：
//   - 相邻两张顶部中心的横向间距 = 牌宽 × stepRatio（0.64），保证每张的牌心完整露出；
//     64% 放不进可用宽度时只缩小间距（加大重叠），牌本身不缩放——此时牌心被右边的牌盖住一部分，
//     只保证左上角信息栏完整；
//   - 单张转角 ≤ maxStepDeg（3.5°）、总角度 ≤ maxAngleDeg（42°）：相邻两张的夹角 = 间距 / 弧长，
//     张数少时按单张上限摊开成紧凑扇形，张数多时半径变大、扇形自然压平；
//   - 中间牌底边固定伸出牌桌底边 cut 牌高（视口常量）；两端牌沿弧线下沉（矢高 + 倾斜），
//     扇形最弯弯到「端牌的牌心刚好不被牌桌底边裁掉」为止，再弯就减小夹角（半径更大、更平）。
// 每张牌的摆法与 computeFan 相同：
//   left: centerX - cardWidth / 2；top: pivotY - cardHeight；transform-origin: 50% 100%
//   transform: rotate(rotateDeg) translateY(-radius) [可出再加 translateY(-lift)]
// 容器高度 = areaHeight，底边在牌桌底边下方 cut × 牌高 + endDrop + lift + 1（由调用方算偏移）。

/** 紧凑扇形的半径下限（圆心到牌底边，牌高为单位） */
const TIGHT_RADIUS = 0.55;
/** 牌的宽高比 */
const ASPECT = 2 / 3;
/** 牌心内容（跳过 / 反转 / 万能的方块，2.3em 见方 = 0.414 牌宽）：中心离牌底边的距离、半边长（牌高为单位） */
const CENTER_MID = 0.476;
const CENTER_HALF = 0.138;
/** 牌心内容中心离牌左缘的最小比例（占牌宽）：再靠左 +2 / +4（最宽的内容，约 0.47 牌宽）就越过牌的左边缘、
 *  盖到左边的牌上 */
const CENTER_X_MIN = 0.23;
/** 牌面内容盒的宽度 / 牌宽（去掉 0.12em × 2 的白边） */
const FACE_WIDTH = 0.9568;
/** 间距比例的下限：再多张也至少露出这么宽一条边，点得中 */
const MIN_STEP_RATIO = 0.06;

/** 牌心内容在牌内的水平位置（占牌宽的比例）：露出一段 [0, 间距] 的中点——内容最宽约 0.47 牌宽，
 *  居中时右缘离下一张牌还有 0.08 牌宽，端牌倾斜时也盖不到；不重叠时 50%，重叠太深时守住下限 */
export function handCenterRatio(stepRatio: number): number {
  return Math.max(CENTER_X_MIN, Math.min(0.5, stepRatio / 2));
}

export interface HandFanCard {
  index: number;
  rotateDeg: number;
}

export interface HandFanLayout {
  count: number;
  /** 牌宽 / 牌高（px），与输入一致 */
  cardWidth: number;
  cardHeight: number;
  /** 圆弧半径（圆心到牌底边，px） */
  radius: number;
  /** 实际总角度（度） */
  angleDeg: number;
  stepDeg: number;
  /** 相邻两张顶部中心的横向间距（px） */
  topStep: number;
  /** 实际的相邻间距（占牌宽的比例）：放得下时等于输入，放不下时更小 */
  stepRatio: number;
  /** 牌心内容中心在牌内的水平位置（占牌宽的比例），下发给牌面 --proto-center-x */
  centerRatio: number;
  /** 可出的牌抬起距离（px） */
  lift: number;
  /** 扇形中心 x（相对牌桌） */
  centerX: number;
  /** 容器底边比中间牌底边低多少（px）：两端牌的底角比中间牌低 sag + dip，再留 1px */
  endDrop: number;
  /** 手牌区容器高度（px，含抬起余量） */
  areaHeight: number;
  /** 圆心 y（相对手牌容器顶） */
  pivotY: number;
  bboxLeft: number;
  bboxRight: number;
  cards: ReadonlyArray<HandFanCard>;
}

export interface HandFanInput {
  count: number;
  /** 牌宽（px），固定不缩放 */
  cardWidth: number;
  /** 单张最大转角（度） */
  maxStepDeg: number;
  /** 扇形总角度上限（度） */
  maxAngleDeg: number;
  /** 相邻两张错开的距离（占牌宽的比例） */
  stepRatio: number;
  /** 手牌外接框的宽度上限（px，相对牌桌）：间距放不进时缩小间距 */
  maxWidth: number;
  /** 扇形中心 x（相对牌桌） */
  centerX: number;
  /** 中间牌底边伸出牌桌底边的距离（占牌高比例） */
  cut: number;
  /** 可出的牌抬起距离（px） */
  lift: number;
}

const EMPTY: HandFanLayout = {
  count: 0,
  cardWidth: 0,
  cardHeight: 0,
  radius: 0,
  angleDeg: 0,
  stepDeg: 0,
  topStep: 0,
  stepRatio: 0,
  centerRatio: 0.5,
  lift: 0,
  centerX: 0,
  endDrop: 0,
  areaHeight: 0,
  pivotY: 0,
  bboxLeft: 0,
  bboxRight: 0,
  cards: [],
};

/** 这个间距比例下，外接框放得进 maxWidth 的最大张数（放得下 = 不用加重叠） */
export function handCapacity(
  cardWidth: number,
  stepRatio: number,
  maxWidth: number,
): number {
  const step = stepRatio * cardWidth;
  return Math.floor((maxWidth - cardWidth) / step) + 1;
}

/** 算一排弧形手牌（见文件头的规则） */
export function computeHandFan(input: HandFanInput): HandFanLayout {
  const n = Math.max(0, Math.round(input.count));
  if (n === 0 || input.cardWidth <= 0) {
    return EMPTY;
  }
  const cardWidth = input.cardWidth;
  const cardHeight = cardWidth / ASPECT;
  const centerX = input.centerX;
  const lift = input.lift;
  if (n === 1) {
    const areaHeight = cardHeight + lift + 1;
    return {
      ...EMPTY,
      count: 1,
      cardWidth,
      cardHeight,
      radius: TIGHT_RADIUS * cardHeight,
      stepRatio: 1,
      centerRatio: 0.5,
      lift,
      centerX,
      areaHeight,
      pivotY: areaHeight - lift - 1 + TIGHT_RADIUS * cardHeight,
      bboxLeft: centerX - cardWidth / 2,
      bboxRight: centerX + cardWidth / 2,
      cards: [{ index: 0, rotateDeg: 0 }],
    };
  }

  // 相邻间距：固定比例；外接框（两端牌的投影 ≤ 整张牌宽）放不进 maxWidth 时缩小
  const stepRatio = Math.max(
    MIN_STEP_RATIO,
    Math.min(
      input.stepRatio,
      (input.maxWidth - cardWidth) / ((n - 1) * cardWidth),
    ),
  );
  const spread = (n - 1) * stepRatio * cardWidth;
  const spreadU = spread / cardHeight;
  const halfMax =
    (Math.min(input.maxStepDeg * (n - 1), input.maxAngleDeg) * Math.PI) / 360;
  // 牌心内容偏离牌轴的距离（牌高为单位）：端牌倾斜时它比居中更低
  const centerOff = Math.abs(
    (handCenterRatio(stepRatio) - 0.5) * FACE_WIDTH * ASPECT,
  );

  /** 半角 θ 下的矢高（牌高为单位）：相邻两张顶部间距固定为 spread，半径随 θ 变 */
  const sagAt = (theta: number): number => {
    const radiusU = Math.max(TIGHT_RADIUS, spreadU / (2 * Math.sin(theta)) - 1);
    return radiusU * (1 - Math.cos(theta));
  };
  /** 端牌牌心最低角伸出牌桌底边的距离（牌高为单位）：≤ 0 即牌心完整留在牌桌上 */
  const overflowAt = (theta: number): number =>
    input.cut +
    sagAt(theta) +
    (CENTER_HALF + centerOff) * Math.sin(theta) -
    (CENTER_MID - CENTER_HALF) * Math.cos(theta);
  // 张数多时按上限的夹角太弯（端牌下沉太多、牌心出屏）：二分收到刚好不出屏
  let half = halfMax;
  if (overflowAt(halfMax) > 0) {
    let low = 0.0001;
    let high = halfMax;
    for (let i = 0; i < 40; i += 1) {
      const mid = (low + high) / 2;
      if (overflowAt(mid) > 0) {
        high = mid;
      } else {
        low = mid;
      }
    }
    half = low;
  }

  const radiusU = Math.max(TIGHT_RADIUS, spreadU / (2 * Math.sin(half)) - 1);
  const radius = radiusU * cardHeight;
  const sag = radius * (1 - Math.cos(half));
  const dip = (cardWidth / 2) * Math.sin(half);
  const endDrop = sag + dip;
  const areaHeight = cardHeight + endDrop + lift + 1;
  const totalDeg = (half * 360) / Math.PI;
  const stepDeg = totalDeg / (n - 1);
  const cards: HandFanCard[] = Array.from({ length: n }, (_, index) => ({
    index,
    rotateDeg: -totalDeg / 2 + index * stepDeg,
  }));
  return {
    count: n,
    cardWidth,
    cardHeight,
    radius,
    angleDeg: totalDeg,
    stepDeg,
    topStep: 2 * (radius + cardHeight) * Math.sin((stepDeg * Math.PI) / 360),
    stepRatio,
    centerRatio: handCenterRatio(stepRatio),
    lift,
    centerX,
    endDrop,
    areaHeight,
    // 两端牌的底角最低：让它落在容器底上方 1px（余下的是抬起余量）
    pivotY: areaHeight - lift - 1 + radius * Math.cos(half) - dip,
    bboxLeft:
      centerX -
      (radius + cardHeight) * Math.sin(half) -
      (cardWidth / 2) * Math.cos(half),
    bboxRight:
      centerX +
      (radius + cardHeight) * Math.sin(half) +
      (cardWidth / 2) * Math.cos(half),
    cards,
  };
}
