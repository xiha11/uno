// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 弧形手牌的几何（纯函数）：牌沿圆弧排布、各自旋转成扇形。只算尺寸与角度，
// 每个变体用自己的 JSX/CSS 摆位——每张牌：
//   left: centerX - cardWidth / 2；top: pivotY - cardHeight（容器高度 = areaHeight，贴牌桌底边）
//   transform-origin: 50% 100%；transform: rotate(rotateDeg) translateY(-radius)
//   选中再加 translateY(-lift)（沿牌自身的径向抬起）
// 张数少时是紧凑扇形（半径固定，弧度同参考图）；张数多时压平（半径变大、角度收到
// 高差上限内），保证顶部每张至少露出 MIN_TOP_STEP 的牌宽，左上角标可认、点得中。

/** 顶部每张牌至少露出的宽度（占牌宽的比例） */
const MIN_TOP_STEP = 0.4;
/** 紧凑扇形的半径（圆心到牌底边），以牌高为单位 */
const TIGHT_RADIUS = 0.55;
/** 单张最大转角（度），张数很少时不至于摊得过开 */
const MAX_STEP_DEG = 18;
/** 中间牌与两端牌底边的高差上限（牌高为单位），限制手牌区高度；
 *  0.27 时两端牌底角比中间牌底边低约 32–33%（不到 1/3 牌高） */
const MAX_SAG = 0.27;
/** 选中抬起距离（牌高为单位） */
const LIFT = 0.12;
/** 牌的宽高比 */
const ASPECT = 2 / 3;

export interface FanBounds {
  /** 手牌可用区域的左右边界（px，相对牌桌） */
  left: number;
  right: number;
  /** 手牌区最大高度（含两端下沉与抬起余量） */
  maxHeight: number;
}

export interface FanInput {
  count: number;
  /** 期望牌宽（px），实际会按可用空间收窄 */
  cardWidth: number;
  /** 扇形总角度上限（度） */
  maxAngleDeg: number;
  bounds: FanBounds;
  /** 左侧要避开的区域右边界（如我的座位牌）；居中摆会压到时改为在它右侧居中 */
  avoidLeft?: number;
}

export interface FanCard {
  index: number;
  rotateDeg: number;
}

export interface FanLayout {
  count: number;
  /** 实际牌宽 / 牌高（px） */
  cardWidth: number;
  cardHeight: number;
  /** 圆弧半径（圆心到牌底边，px） */
  radius: number;
  /** 实际总角度（度） */
  angleDeg: number;
  stepDeg: number;
  /** 选中抬起距离（px） */
  lift: number;
  /** 扇形中心 x（相对牌桌） */
  centerX: number;
  /** 手牌区实际高度（px），容器贴底边 */
  areaHeight: number;
  /** 圆心 y（相对手牌容器顶） */
  pivotY: number;
  bboxLeft: number;
  bboxRight: number;
  cards: ReadonlyArray<FanCard>;
}

const EMPTY: FanLayout = {
  count: 0,
  cardWidth: 0,
  cardHeight: 0,
  radius: 0,
  angleDeg: 0,
  stepDeg: 0,
  lift: 0,
  centerX: 0,
  areaHeight: 0,
  pivotY: 0,
  bboxLeft: 0,
  bboxRight: 0,
  cards: [],
};

function solve(input: FanInput, left: number, right: number): FanLayout {
  const n = input.count;
  if (n <= 0) {
    return EMPTY;
  }
  const centerX = (left + right) / 2;
  const availWidth = right - left;
  // 先以「牌高 = 1」为单位求形状，再整体缩放
  const maxHalf =
    (Math.min(input.maxAngleDeg, MAX_STEP_DEG * (n - 1)) * Math.PI) / 360;
  const requiredSpread = (n - 1) * MIN_TOP_STEP * ASPECT;
  let radius = TIGHT_RADIUS;
  let half = maxHalf;
  if (2 * (radius + 1) * Math.sin(half) < requiredSpread) {
    // 压平：由 sag ≈ 展开量 / 2 · tan(θ/4) ≤ MAX_SAG 解出角度，半径随之变大
    const flatHalf = 2 * Math.atan((2 * MAX_SAG) / requiredSpread);
    half = Math.min(maxHalf, flatHalf);
    radius = Math.max(TIGHT_RADIUS, requiredSpread / (2 * Math.sin(half)) - 1);
  }
  const cos = Math.cos(half);
  const sin = Math.sin(half);
  const sag = radius * (1 - cos);
  const dip = (ASPECT / 2) * sin;
  const unitHeight = 1 + sag + dip + LIFT + 0.01;
  const unitWidth = 2 * (radius + 1) * sin + ASPECT * cos;
  const scale = Math.max(
    8,
    Math.min(
      input.cardWidth / ASPECT,
      availWidth / unitWidth,
      input.bounds.maxHeight / unitHeight,
    ),
  );
  const cardHeight = scale;
  const cardWidth = scale * ASPECT;
  const radiusPx = radius * scale;
  const areaHeight = unitHeight * scale;
  const totalDeg = (half * 360) / Math.PI;
  const stepDeg = n > 1 ? totalDeg / (n - 1) : 0;
  const cards: FanCard[] = Array.from({ length: n }, (_, index) => ({
    index,
    rotateDeg: n > 1 ? -totalDeg / 2 + index * stepDeg : 0,
  }));
  return {
    count: n,
    cardWidth,
    cardHeight,
    radius: radiusPx,
    angleDeg: totalDeg,
    stepDeg,
    lift: LIFT * scale,
    centerX,
    areaHeight,
    // 两端牌的底角最低：让它落在容器底上方 1px（下缘不裁）
    pivotY: areaHeight - 1 + radiusPx * cos - (cardWidth / 2) * sin,
    bboxLeft: centerX - (unitWidth / 2) * scale,
    bboxRight: centerX + (unitWidth / 2) * scale,
    cards,
  };
}

/** 算一排弧形手牌：先按整个区域居中，左端压到 avoidLeft 时改在它右侧的区域里居中 */
export function computeFan(input: FanInput): FanLayout {
  const centered = solve(input, input.bounds.left, input.bounds.right);
  if (input.avoidLeft === undefined || centered.count === 0) {
    return centered;
  }
  if (centered.bboxLeft >= input.avoidLeft) {
    return centered;
  }
  return solve(input, input.avoidLeft, input.bounds.right);
}
