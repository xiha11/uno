// 原型（一次性代码，不进 main）：变体 A 对手牌背扇的几何（纯函数），给 OpponentBacks 与 VariantA 用。
// 以座位为轴朝牌桌中心展开，像真人持牌：根部在靠边一侧、自由端指向桌心，
// 与「我」的手牌（根部在下沿、向上展开）互为镜像——
//   top    根部在上沿，牌身倒置，向下展开（rotate 180°）
//   left   根部在左沿，牌顶朝右，向右展开（rotate 90°）
//   right  根部在右沿，牌顶朝左，向左展开（rotate -90°）
// 算法：先按「我」的摆法（根部在下、向上展开）在一个正方形里排好，调用方再把正方形绕中心转过去。
// 张数多时角度封顶，自然压紧只露边。

export type BackSide = "top" | "left" | "right";

/** 各边对应的旋转角（度）：把正方形的底边（根部）转到座位所在的那条牌桌边 */
export const SIDE_ROTATION: Record<BackSide, number> = {
  top: 180,
  left: 90,
  right: -90,
};

/** 紧凑扇形的半径（圆心到牌背底边，牌高为单位） */
const RADIUS = 0.55;
/** 相邻两张错开的角度（度） */
const STEP_DEG = 7;
/** 扇形总角度上限的一半（度）：到了就只压紧不再摊开 */
const MAX_HALF_DEG = 20;
/** 最多画这么多张（再多只露边，没意义） */
const MAX_COUNT = 30;

const MAX_HALF_RAD = (MAX_HALF_DEG * Math.PI) / 180;

/** 扇形从根部那条线伸出去多远（牌高为单位）：中间牌的顶边最远 = 牌高 + sag + dip。
 *  按角度上限算，布局用它决定座位牌离牌桌边多远 */
export const OPPONENT_REACH_UNITS =
  1 + RADIUS * (1 - Math.cos(MAX_HALF_RAD)) + (1 / 3) * Math.sin(MAX_HALF_RAD);

export interface OpponentFanGeometry {
  /** 正方形边长（px） */
  size: number;
  /** 从正方形底边（根部）到中间牌顶边的距离（px） */
  reach: number;
  /** 圆弧半径（px） */
  radius: number;
  cards: ReadonlyArray<{ left: number; top: number; rotateDeg: number }>;
}

/** 算一扇牌背的几何：牌背底部锚在正方形底边上方，各自转开 */
export function computeOpponentFan(
  count: number,
  backWidth: number,
): OpponentFanGeometry {
  const n = Math.max(0, Math.min(MAX_COUNT, Math.round(count)));
  const backHeight = backWidth * 1.5;
  if (n === 0) {
    return { size: 0, reach: 0, radius: 0, cards: [] };
  }
  const halfDeg = n > 1 ? Math.min(MAX_HALF_DEG, STEP_DEG * (n - 1)) : 0;
  const half = (halfDeg * Math.PI) / 180;
  const radius = RADIUS * backHeight;
  const sag = radius * (1 - Math.cos(half));
  const dip = (backWidth / 2) * Math.sin(half);
  const spread = 2 * (radius + backHeight) * Math.sin(half);
  const width = spread + backWidth * Math.cos(half);
  const reach = backHeight + sag + dip;
  const size = Math.ceil(Math.max(width, reach + 2)) + 2;
  // 两端牌的底角最低：让它落在正方形底边上方 1px
  const pivotY =
    size - 1 + radius * Math.cos(half) - (backWidth / 2) * Math.sin(half);
  const left = (size - backWidth) / 2;
  const top = pivotY - backHeight;
  const cards = Array.from({ length: n }, (_, index) => ({
    left,
    top,
    rotateDeg: n > 1 ? -halfDeg + (index * 2 * halfDeg) / (n - 1) : 0,
  }));
  return { size, reach, radius, cards };
}
