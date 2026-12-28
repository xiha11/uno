// 原型（一次性代码，不进 main）：变体 A 的版面常量表（纯函数）。
// A 的所有位置与大小只由牌桌框尺寸决定，与人数、手牌张数、对局阶段都无关：
// 这里按框高取值，VariantA 只做渲染。三个基准视口：小横屏 360 高、手机横屏 390 高、桌面 720 高；
// 其余框高在基准之间分段线性插值，低于 360 用小横屏的值、高于 720 用桌面的值
// （「铺满」视口按实测框高同样插值）。横向位置一律是框宽的百分比，贴边的元素（左侧座位、
// 我的座位块）用固定像素。
//
// ── 三个基准视口的值（小横屏 / 手机横屏 / 桌面）──
//   顶部座位槽 3 个：块左上角 y = 4，x 中心 30% / 50% / 70%
//   左右座位槽各 2 个：贴边 8px，块顶 22–23% / 46%（桌面 28% / 50%）
//   座位块：头像 36、行高 13、牌背 22×33（桌面 48 / 15 / 28×42），块高随之固定；
//           顶部对手块宽度也固定（129 / 150，放得下「房主 UNO!」并排），不随徽章变
//   我的座位块：左下角 (12, 距底 8)
//   方向环：中心 (50%, 42%)、外径 126（桌面 (50%, 46%)、281）；弃牌顶张 56（桌面 135）
//   摸牌堆：中心 x 66%（桌面 69%）、牌背 44（桌面 108），竖向与环心齐平
//   手牌：牌宽 78 / 90 / 136，相邻间距 64% 牌宽，单张转角 ≤ 3.5°、总角 ≤ 42°，
//         可出的牌抬起 26–28（桌面 36），下缘伸出 25%（桌面 15%）；
//         中心 = 我的座位块右缘 + 6 + 手牌最大宽度的一半（满宽时正好让开我的座位块）
//   操作区：环底下方 3px（桌面 6px）起，与手牌同一个中心 x

/** 基准框高 */
const FRAME_SMALL = 360;
const FRAME_PHONE = 390;
const FRAME_DESKTOP = 720;

/** 手牌宽度上限占框宽的比例：64% 间距放不进时只加大重叠（见 handFan.ts） */
const HAND_WIDTH_FRACTION = 0.86;
/** 满宽手牌的左缘离我的座位块右缘的距离、右缘离牌桌右边的距离 */
const HAND_SEAT_GAP = 6;
const HAND_EDGE = 8;

type Stops = ReadonlyArray<readonly [number, number]>;

/** 分段线性插值（两端夹紧） */
function lerp(height: number, stops: Stops): number {
  const first = stops[0];
  if (height <= first[0]) {
    return first[1];
  }
  for (let index = 1; index < stops.length; index += 1) {
    const stop = stops[index];
    if (height <= stop[0]) {
      const prev = stops[index - 1];
      return (
        prev[1] +
        ((stop[1] - prev[1]) * (height - prev[0])) / (stop[0] - prev[0])
      );
    }
  }
  return stops[stops.length - 1][1];
}

/** 紧凑框（≤ 390 高）与桌面（720 高）之间插值 */
const tall = (compact: number, desktop: number): Stops => [
  [FRAME_PHONE, compact],
  [FRAME_DESKTOP, desktop],
];

export interface LayoutMetrics {
  width: number;
  height: number;
  /** 框高低于 480：手机横屏 / 小横屏的紧凑排法（「点击摸牌」文字与箭头并排） */
  compact: boolean;

  // ===== 杂项 =====
  /** 牌桌四周留白（菜单按钮、最近动作列表） */
  edge: number;
  /** 摸牌堆下方文字的字号 */
  smallFont: number;
  /** 「点击摸牌」字号 */
  hintFont: number;
  /** 左上角菜单按钮边长 */
  menuSize: number;
  /** 菜单按钮底 → 最近动作列表顶 */
  recentGap: number;

  // ===== 座位块 =====
  avatar: number;
  seatFont: number;
  seatLine: number;
  badgeFont: number;
  seatPadV: number;
  seatPadH: number;
  seatGap: number;
  seatTextMin: number;
  timerOffset: number;
  /** 对手牌背的宽度（高度 = 1.5 倍） */
  backW: number;
  /** 牌背扇的根部塞到座位块后面的深度 */
  backOverlap: number;
  /** 横排块（顶部座位 / 我）的高度 */
  rowSeatH: number;
  /** 顶部对手块的宽度（固定，放得下「房主 UNO!」并排） */
  seatRowW: number;
  /** 竖排块（左右座位）的高度 */
  colSeatH: number;
  /** 顶部座位槽：块左上角 y 与 3 个槽的 x 中心（框宽比例） */
  topSeatY: number;
  topSeatX: readonly [number, number, number];
  /** 左右座位槽：贴边距离与两个槽的块顶 y（框高比例） */
  sideSeatX: number;
  sideSeatY: readonly [number, number];
  /** 我的座位块：左下角，宽度按内容（我 / 手牌数 / 计时） */
  mySeatX: number;
  mySeatBottom: number;
  mySeatW: number;

  // ===== 弃牌堆 + 方向环 =====
  ringCx: number;
  ringCy: number;
  /** 方向环（含箭头）的框，边长 = 外径 */
  ringSize: number;
  /** 环线粗细 */
  ringStroke: number;
  /** 弃牌顶张牌宽 */
  discardW: number;
  /** 弃牌散开的角度上限（度）与位移上限 */
  scatterDeg: number;
  scatterShift: number;

  // ===== 摸牌堆 =====
  pileCx: number;
  /** 摸牌堆牌背宽度 */
  pileBackW: number;
  /** 「点击摸牌」底边 → 牌堆顶 */
  hintGap: number;

  // ===== 手牌 =====
  /** 固定牌宽（滑块系数另乘） */
  handCardW: number;
  /** 可出的牌抬起距离 */
  handLift: number;
  /** 中间牌底边伸出牌桌底边的距离（牌高比例） */
  handCut: number;
  /** 手牌中心 x（px，相对牌桌）：满宽手牌的左缘正好让开我的座位块 */
  handCx: number;
  /** 手牌外接框的宽度上限 */
  handMaxW: number;

  // ===== 操作区 =====
  /** 环底 → 操作区顶 */
  actionGap: number;
}

/** 取这个框尺寸下的全部版面常量 */
export function layoutMetrics(width: number, height: number): LayoutMetrics {
  const compact = height < 480;
  const avatar = lerp(height, tall(36, 48));
  const seatLine = lerp(height, tall(13, 15));
  const seatPadV = lerp(height, tall(1, 2));
  const seatGap = lerp(height, tall(3, 4));
  // 头像根元素带 2px 边框
  const avatarBox = avatar + 4;
  const seatLines = 3;
  // 座位块边框 1px × 2
  const seatBorder = 2;
  const ringSize = lerp(height, tall(126, 281));
  const seatPadH = lerp(height, tall(6, 8));
  const seatTextMin = lerp(height, tall(32, 44));
  const mySeatX = 12;
  // 我的座位块按内容取宽（我 / 手牌数 / 计时，没有徽章）
  const mySeatW = seatPadH * 2 + seatBorder + avatarBox + seatGap + seatTextMin;
  const handLeftMin = mySeatX + mySeatW + HAND_SEAT_GAP;
  const handMaxW = Math.min(
    HAND_WIDTH_FRACTION * width,
    width - handLeftMin - HAND_EDGE,
  );

  return {
    width,
    height,
    compact,

    edge: lerp(height, tall(2, 8)),
    smallFont: lerp(height, tall(11, 12)),
    hintFont: lerp(height, tall(12, 14)),
    menuSize: lerp(height, tall(28, 40)),
    recentGap: lerp(height, tall(6, 8)),

    avatar,
    seatFont: lerp(height, tall(11, 12.5)),
    seatLine,
    badgeFont: lerp(height, tall(10, 11)),
    seatPadV,
    seatPadH,
    seatGap,
    seatTextMin,
    timerOffset: lerp(height, tall(-4, -9)),
    backW: lerp(height, tall(22, 28)),
    backOverlap: 8,
    rowSeatH:
      Math.max(avatarBox, seatLines * seatLine) + seatPadV * 2 + seatBorder,
    seatRowW: lerp(height, tall(129, 150)),
    colSeatH:
      avatarBox + seatGap + seatLines * seatLine + seatPadV * 2 + seatBorder,
    topSeatY: 4,
    topSeatX: [0.3, 0.5, 0.7],
    sideSeatX: 8,
    sideSeatY: [
      lerp(height, [
        [FRAME_SMALL, 0.22],
        [FRAME_PHONE, 0.23],
        [FRAME_DESKTOP, 0.28],
      ]),
      lerp(height, [
        [FRAME_SMALL, 0.46],
        [FRAME_PHONE, 0.46],
        [FRAME_DESKTOP, 0.5],
      ]),
    ],
    mySeatX,
    mySeatBottom: 8,
    mySeatW,

    ringCx: width / 2,
    ringCy: Math.round(height * lerp(height, tall(0.42, 0.46))),
    ringSize: Math.round(ringSize),
    ringStroke: lerp(height, tall(6, 11)),
    discardW: lerp(height, tall(56, 135)),
    scatterDeg: lerp(height, tall(16, 20)),
    scatterShift: lerp(height, tall(3, 4)),

    pileCx: Math.round(width * lerp(height, tall(0.66, 0.69))),
    pileBackW: lerp(height, tall(44, 108)),
    hintGap: lerp(height, tall(4, 10)),

    handCardW: lerp(height, [
      [FRAME_SMALL, 78],
      [FRAME_PHONE, 90],
      [FRAME_DESKTOP, 136],
    ]),
    handLift: lerp(height, [
      [FRAME_SMALL, 26],
      [FRAME_PHONE, 28],
      [FRAME_DESKTOP, 36],
    ]),
    handCut: lerp(height, tall(0.25, 0.15)),
    handCx: Math.round(handLeftMin + handMaxW / 2),
    handMaxW,

    actionGap: lerp(height, tall(3, 6)),
  };
}
