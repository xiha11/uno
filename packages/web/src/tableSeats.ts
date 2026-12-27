// 牌桌座位布局（issue #6）：把全部座位沿椭圆均匀排布，围住中央牌桌。
// 「我」固定在正下方（屏幕角度 90°），其余座位从我开始按出牌方向绕行：
// forward 沿屏幕正向绕行（角度递增），backward 反向绕行（角度递减）。
// 返回与座位下标（match.players 的顺序）对应的位置，百分比定位、互不相同。
// 手机竖屏（≤480px 断点，见 MatchTable.module.css）下椭圆放不下：其他玩家的
// 座位牌改到牌桌上方的条里按行排列（一行放不下就换行，条本身是 flex-wrap，
// 位置交给布局，「我」的座位牌仍在正下方），这里的窄屏逻辑只定排列顺序。

export interface SeatPosition {
  xPercent: number;
  yPercent: number;
}

/** 椭圆水平半径（容器宽度的百分比） */
const RADIUS_X = 38;
/** 椭圆垂直半径（容器高度的百分比） */
const RADIUS_Y = 34;
/** 「我」的角度：屏幕坐标 y 向下，90° 是正下方 */
const MY_ANGLE_DEGREES = 90;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** 全部座位沿牌桌周边的位置；第 i 项对应座位 i（含我，meIndex 是我的座位下标） */
export function computeSeatPositions(
  playerCount: number,
  meIndex: number,
  direction: "forward" | "backward",
): SeatPosition[] {
  const stepDegrees = 360 / playerCount;
  const clockwise = direction === "forward" ? 1 : -1;
  const positions: SeatPosition[] = [];
  for (let seatIndex = 0; seatIndex < playerCount; seatIndex += 1) {
    const angleDegrees =
      MY_ANGLE_DEGREES + clockwise * (seatIndex - meIndex) * stepDegrees;
    const angle = toRadians(angleDegrees);
    positions.push({
      xPercent: 50 + RADIUS_X * Math.cos(angle),
      yPercent: 50 + RADIUS_Y * Math.sin(angle),
    });
  }
  return positions;
}

/**
 * 窄屏牌桌上方条里其他玩家座位牌的排列顺序：从我的下家开始按出牌方向
 * 依次排（与桌面椭圆的绕行次序一致），不含我；第 i 项是座位下标
 * （match.players 的顺序），条内从左到右、放不下换行继续。
 */
export function narrowSeatOrder(
  playerCount: number,
  meIndex: number,
  direction: "forward" | "backward",
): number[] {
  const order: number[] = [];
  for (let step = 1; step < playerCount; step += 1) {
    const offset = direction === "forward" ? step : -step;
    order.push(
      (((meIndex + offset) % playerCount) + playerCount) % playerCount,
    );
  }
  return order;
}
