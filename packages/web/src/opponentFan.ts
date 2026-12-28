// 对手牌背扇的几何（ticket #28，照原型分支的 opponentFan 重写）：
// 以座位为轴朝牌桌中心展开，像真人把手牌展成扇——根部在靠座位块的一侧、自由端
// 指向桌心，与「我」的手牌（根部在下沿、向上展开）互为镜像：
//   top    根部在上沿，牌身倒置，向下展开（rotate 180°）
//   left   根部在左沿，牌顶朝右，向右展开（rotate 90°）
//   right  根部在右沿，牌顶朝左，向左展开（rotate -90°）
// 算法：先按「我」的摆法（根部在下、向上展开）在一个正方形里排好，调用方
// 再把正方形绕中心转过去（SIDE_ROTATION）。张数多时角度封顶，自然压紧只露边。

import type { TableSeatSide } from "./tableLayout";

/** 各边对应的旋转角（度）：把正方形的底边（根部）转到座位所在的那条牌桌边 */
export const SIDE_ROTATION: Record<TableSeatSide, number> = {
  top: 180,
  left: 90,
  right: -90,
};

/** 紧凑扇形的半径（圆心到牌背底边，牌背高的比例） */
const RADIUS_RATIO = 0.55;
/** 相邻两张错开的角度（度） */
const STEP_DEG = 7;
/** 扇形总角度上限的一半（度）：到了就只压紧不再摊开 */
const MAX_HALF_DEG = 20;
/** 扇的根部塞进座位块的深度（px）：tableLayout 的牌背预留区照它回扣 */
export const FAN_TUCK = 8;

/** 牌背扇的区域上界（px）：预留牌背区要按它算 */
export interface FanBounds {
  /** 牌背到根部线（正方形底边）的伸出距离上界 */
  reach: number;
  /** 牌背到正方形中线的距离上界，扇沿座位边方向的半宽 */
  halfSpan: number;
}

/** 一张牌背在正方形里的摆位：先摆好盒子，再绕底部中心转开、抬起 radius */
export interface OpponentFanCard {
  left: number;
  top: number;
  rotateDeg: number;
}

export interface OpponentFanGeometry {
  /** 正方形边长（px）：所有牌背连同转角都装在里面 */
  size: number;
  /** 圆弧半径（px）：渲染时每张牌背沿自身方向抬起这段距离 */
  radius: number;
  cards: ReadonlyArray<OpponentFanCard>;
}

/** 一张牌背绕底部中心转开时，最高能翘到枢轴上方多远：顶角在
 *  |角度| = atan((牌宽/2)/(牌高+radius)) 时最高（2:3 的牌约 12.1°），
 *  扇的半角没到这个角度就取半角处的值 */
function cornerLift(
  backWidth: number,
  backHeight: number,
  radius: number,
  half: number,
): number {
  const halfWidth = backWidth / 2;
  const arm = backHeight + radius;
  const pivotAngle = Math.atan2(halfWidth, arm);
  return half >= pivotAngle
    ? Math.hypot(halfWidth, arm)
    : halfWidth * Math.sin(half) + arm * Math.cos(half);
}

/**
 * 牌背扇的区域上界：张数 ≥ 4 半角就到 MAX_HALF_DEG 顶，按它取上界，
 * 对所有张数成立。tableLayout 的牌背预留区（seatSlots 的 backs）从这里算，
 * 不再自己重抄一份几何。
 */
export function fanBounds(backWidth: number): FanBounds {
  const backHeight = backWidth * 1.5;
  const half = (MAX_HALF_DEG * Math.PI) / 180;
  const radius = RADIUS_RATIO * backHeight;
  return {
    // 枢轴距根部线的落差 + 顶角翘高（转角居中的牌背外顶角比端牌更高）
    reach:
      1 -
      radius * Math.cos(half) +
      (backWidth / 2) * Math.sin(half) +
      cornerLift(backWidth, backHeight, radius, half),
    halfSpan:
      (backWidth / 2) * Math.cos(half) + (backHeight + radius) * Math.sin(half),
  };
}

/**
 * 算一扇牌背的几何：牌背底部锚在正方形底边上方，各自转开。
 * 角度按张数从 -halfDeg 到 +halfDeg 均分；张数超过角度上限后只压紧间距。
 */
export function computeOpponentFan(
  count: number,
  backWidth: number,
): OpponentFanGeometry {
  const n = Math.max(0, Math.round(count));
  const backHeight = backWidth * 1.5;
  if (n === 0) {
    return { size: 0, radius: 0, cards: [] };
  }
  const halfDeg = n > 1 ? Math.min(MAX_HALF_DEG, STEP_DEG * (n - 1)) : 0;
  const half = (halfDeg * Math.PI) / 180;
  const radius = RADIUS_RATIO * backHeight;
  const sag = radius * (1 - Math.cos(half));
  const dip = (backWidth / 2) * Math.sin(half);
  const spread = 2 * (radius + backHeight) * Math.sin(half);
  const width = spread + backWidth * Math.cos(half);
  const reachCenter = backHeight + sag + dip;
  const size = Math.ceil(Math.max(width, reachCenter + 2)) + 2;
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
  return {
    size,
    radius,
    cards,
  };
}
