// 牌桌固定布局（issue #25 / ticket #27）：整张牌桌的位置与大小只由牌桌框尺寸
// 决定，不随人数、手牌张数、对局阶段变化。数值集中写在本文件：
// 三个基准视口给值（小横屏 740×360、手机横屏 844×390、桌面 1280×720），其余框高
// 在基准之间分段线性插值、两端夹紧；px 值插值，百分比量按框宽/框高取。
// 座位槽固定：顶部三槽（中心 x 30% / 50% / 70%）、左右各两槽（贴边 8px）。
// 对手按出牌方向落到三条边上：我在左下角，正向（屏幕顺时针）从我的下家起沿
// 「左边自下而上 → 顶边自左而右 → 右边自上而下」依次落槽；反向整体镜像
// （左右互换、边内顺序颠倒）。单边只有 1 个对手时落上槽，顶部 1 个用中间槽。
// 规格表没给、按本 ticket 定死的取值：牌高 = 牌宽 × 1.5；顶部座位块 144/144/150 宽、
// 44/44/66 高（桌面多一行徽章）；侧边座位块宽 96，高容四行文本但不超过与相邻槽、
// 手牌区的间隙（紧凑视口只容三行）；我的座位块高按三行算 44/44/58。

import type { PlayDirection } from "@uno/client-core";
import { fanBounds, FAN_TUCK } from "./opponentFan";

/** 牌桌框尺寸（CSS px） */
export interface TableFrame {
  width: number;
  height: number;
}

export interface TableRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type TableSeatSide = "top" | "left" | "right";

export interface TableSeatSlot {
  side: TableSeatSide;
  /** 边内槽序号：顶边自左而右 0..2，左右边自上而下 0..1 */
  index: number;
  /** 座位块 */
  rect: TableRect;
  /** 牌背扇可展开的区域（根部贴座位块朝桌心的一侧） */
  backs: TableRect;
}

export interface TableLayoutMetrics {
  width: number;
  height: number;

  // ===== 杂项 =====
  /** 牌桌四周留白（菜单按钮、最近动作列表的起点） */
  edge: number;
  /** 左上角菜单按钮边长 */
  menuSize: number;
  /** 菜单按钮底 → 最近动作顶 */
  recentGap: number;
  /** 最近动作一行的高度（按小字号 + 4 取） */
  recentLine: number;
  /** 摸牌堆下方文字的字号 */
  smallFont: number;
  /** 「点击摸牌」字号 */
  hintFont: number;

  // ===== 座位块 =====
  avatar: number;
  /** 昵称 / 手牌数 / 徽章的行高 */
  seatLine: number;
  seatGap: number;
  seatPadV: number;
  /** 座位块上下边框合计 */
  seatBorder: number;
  /** 对手牌背宽度（高 = 1.5 倍） */
  backW: number;
  backH: number;
  /** 顶部座位槽：块左上角 y 与三槽中心 x（框宽比例） */
  topSeatY: number;
  topSeatX: readonly [number, number, number];
  /** 顶部座位块（各视口固定） */
  topBlockW: number;
  topBlockH: number;
  /** 左右座位槽：贴边距离与两槽块顶 y（px，按框高取） */
  sideSeatX: number;
  sideSlotTop: readonly [number, number];
  /** 左右座位块 */
  sideBlockW: number;
  sideBlockH: number;
  /** 我的座位块（左下角） */
  mySeatX: number;
  mySeatBottom: number;
  mySeatW: number;
  mySeatH: number;

  // ===== 方向环 + 弃牌堆 =====
  ringCx: number;
  ringCy: number;
  /** 方向环（含箭头）外接框边长 = 外径 */
  ringSize: number;
  ringStroke: number;
  /** 弃牌顶张牌宽（高 = 1.5 倍） */
  discardW: number;
  discardH: number;
  /** 弃牌散开的角度上限（度）与位移上限 */
  scatterDeg: number;
  scatterShift: number;

  // ===== 摸牌堆 =====
  pileCx: number;
  pileBackW: number;
  pileBackH: number;
  /** 摸牌堆整组（提示、牌背堆、两行文字）的宽度 */
  pileRegionW: number;
  /** 「点击摸牌」底边 → 牌堆顶 */
  hintGap: number;

  // ===== 手牌 =====
  handCardW: number;
  handCardH: number;
  /** 可出的牌抬起距离 */
  handLift: number;
  /** 中间牌下缘伸出牌桌底边的距离（牌高比例） */
  handCut: number;
  /** 相邻牌间距 = 牌宽 × handStepRatio */
  handStepRatio: number;
  /** 单张转角上限（度） */
  handMaxStepDeg: number;
  /** 扇形总角度上限（度） */
  handMaxAngleDeg: number;
  /** 手牌最大宽度占牌桌宽的比例 */
  handWidthFraction: number;
  /** 手牌左界（我的座位块右缘 + 6） */
  handLeftMin: number;
  /** 手牌最大宽度 */
  handMaxW: number;
  /** 手牌中心 x */
  handCx: number;
  /** 手牌可见区顶（含抬起量；伸出屏幕的部分不算） */
  handTop: number;
  /** 手牌扇形容器的顶边（未抬起的牌的顶边 = 可见区顶 + 抬起量） */
  handFanTop: number;

  // ===== 操作区 =====
  /** 环底 → 操作区顶 */
  actionGap: number;

  // ===== 牌背扇 =====
  /** 牌背扇伸出座位块边缘的距离（根部塞进座位块 opponentFan 的 FAN_TUCK） */
  backsReach: number;
  /** 牌背扇沿座位块一边方向上的半宽 */
  backsHalfSpan: number;
}

export interface TableLayout {
  /** 每个对手一项，按出牌顺序（第一项是我的下家） */
  seatSlots: TableSeatSlot[];
  mySeat: TableRect;
  ring: TableRect;
  drawPile: TableRect;
  hand: TableRect;
  actionArea: TableRect;
  menu: TableRect;
  recentActions: TableRect;
  /** 音乐 / 音效开关组（#45）：默认右上角，挡到座位槽就改放菜单按钮旁 */
  soundToggles: TableRect;
  metrics: TableLayoutMetrics;
}

/** 基准框高：小横屏 / 手机横屏 / 桌面 */
const FRAME_SMALL = 360;
const FRAME_PHONE = 390;
const FRAME_DESKTOP = 720;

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

/** 紧凑两视口（360 / 390 同值）与桌面（720）之间插值 */
const tall = (compact: number, desktop: number): Stops => [
  [FRAME_SMALL, compact],
  [FRAME_PHONE, compact],
  [FRAME_DESKTOP, desktop],
];

/** 对手数 → [左, 上, 右] 各几个（超出 1–7 按 7 个对手的铺法） */
const SPLIT: Record<number, readonly [number, number, number]> = {
  1: [0, 1, 0],
  2: [1, 0, 1],
  3: [1, 1, 1],
  4: [1, 2, 1],
  5: [1, 3, 1],
  6: [2, 2, 2],
  7: [2, 3, 2],
};

/** 顶边的槽位分配：1 个对手用中间槽，2 个用左右两槽，3 个全用 */
function topSlotOf(total: number, order: number): number {
  if (total === 1) {
    return 1;
  }
  if (total === 2) {
    return order === 0 ? 0 : 2;
  }
  return order;
}

/**
 * 对手数与出牌方向 → 出牌顺序第 k 个对手（0 = 我的下家）落在哪条边的哪个
 * 边内槽：正向（屏幕顺时针）「左边自下而上 → 顶边自左而右 → 右边自上而下」，
 * 反向整体镜像。座位落边与框尺寸无关，seatSideForPlayer 与 tableLayout
 * 共用这一份分配。
 */
function seatPlacements(
  opponentCount: number,
  direction: PlayDirection,
): Array<{ side: TableSeatSide; index: number }> {
  const [leftCount, topCount, rightCount] = SPLIT[opponentCount] ?? [2, 3, 2];
  const placements: Array<{ side: TableSeatSide; index: number }> = [];
  if (direction === "forward") {
    // 屏幕顺时针：左边自下而上 → 顶边自左而右 → 右边自上而下
    for (let order = 0; order < leftCount; order += 1) {
      placements.push({ side: "left", index: leftCount - 1 - order });
    }
    for (let order = 0; order < topCount; order += 1) {
      placements.push({ side: "top", index: topSlotOf(topCount, order) });
    }
    for (let order = 0; order < rightCount; order += 1) {
      placements.push({ side: "right", index: order });
    }
  } else {
    // 反向镜像：右边自下而上 → 顶边自右而左 → 左边自上而下
    for (let order = 0; order < leftCount; order += 1) {
      placements.push({ side: "right", index: leftCount - 1 - order });
    }
    for (let order = 0; order < topCount; order += 1) {
      placements.push({
        side: "top",
        index: topSlotOf(topCount, topCount - 1 - order),
      });
    }
    for (let order = 0; order < rightCount; order += 1) {
      placements.push({ side: "left", index: order });
    }
  }
  return placements;
}

/** 区域矩形 → 绝对定位的内联样式（left/top/width/height 四字段） */
export function rectStyle(rect: TableRect): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

/** 两个矩形是否相交（共享一条边不算相交；tableLayout.test.ts 用同一语义） */
function rectsIntersect(a: TableRect, b: TableRect): boolean {
  return (
    a.left < b.left + b.width &&
    b.left < a.left + a.width &&
    a.top < b.top + b.height &&
    b.top < a.top + a.height
  );
}

/** 是否紧凑视口（没到桌面基准 720 的档：座位块只容三行、「点击摸牌」提示
 *  横排省高度）。数值取自 metrics，与各处自己比框高说同一种话 */
export function isCompact(metrics: TableLayoutMetrics): boolean {
  return metrics.height < FRAME_DESKTOP;
}

/**
 * 座位下标 → seatSlots 下标：对手按出牌顺序落槽（我的下家是第 0 个，再沿
 * 出牌方向数），playerIndex 的出牌顺序号 = 相对我在出牌方向上的第几个对手。
 * SeatLayer 摆座位块、useMatchAnimations 认出牌者坐哪条边都用这一个换算。
 * 我自己（playerIndex = meIndex）不在 seatSlots 里，调用方自行处理。
 */
export function seatSlotIndexForPlayer(
  playerCount: number,
  meIndex: number,
  playerIndex: number,
): number {
  return (
    (((playerIndex - meIndex - 1) % playerCount) + playerCount) % playerCount
  );
}

/**
 * 玩家下标 → 座位落在哪条边（不出矩形、不量框）：按对手数与出牌方向查
 * 槽位分配（seatPlacements），座位下标 → 槽下标仍走 seatSlotIndexForPlayer。
 * 座位落边只跟对手数与方向有关、与框尺寸无关——牌桌之外的消费方（对局
 * 音效的声像、出牌滑入动画的来向）用它，不必为读座位边拼一个退化框。
 * playerIndex 是我自己时返回 undefined（我没有座位槽）；其余下标沿出牌
 * 顺序按模数落槽（与 seatSlotIndexForPlayer 同一语义）。
 */
export function seatSideForPlayer(
  opponentCount: number,
  meIndex: number,
  playerIndex: number,
  direction: PlayDirection,
): TableSeatSide | undefined {
  if (playerIndex === meIndex) {
    return undefined;
  }
  const slotIndex = seatSlotIndexForPlayer(
    opponentCount + 1,
    meIndex,
    playerIndex,
  );
  return seatPlacements(opponentCount, direction)[slotIndex]?.side;
}

/** 取这个框尺寸、对手数与出牌方向下的整张牌桌布局 */
export function tableLayout(
  frame: TableFrame,
  opponentCount: number,
  direction: PlayDirection,
): TableLayout {
  const { width, height } = frame;

  // ===== 插值 =====
  const edge = lerp(height, tall(2, 8));
  const menuSize = lerp(height, tall(28, 40));
  const recentGap = lerp(height, tall(6, 8));
  const smallFont = lerp(height, tall(11, 12));
  const hintFont = lerp(height, tall(12, 14));

  const avatar = lerp(height, tall(36, 48));
  const seatLine = lerp(height, tall(13, 15));
  const seatGap = lerp(height, tall(3, 4));
  const seatPadV = lerp(height, tall(1, 2));
  const seatBorder = 2;
  const backW = lerp(height, tall(22, 28));
  const backH = backW * 1.5;
  const topBlockW = lerp(height, tall(144, 150));
  const topBlockH = lerp(height, tall(44, 66));
  const mySeatW = lerp(height, tall(89, 118));
  const mySeatH = lerp(height, tall(44, 58));
  const topSeatX = [0.3, 0.5, 0.7] as const;

  const ringSize = Math.round(lerp(height, tall(126, 281)));
  const ringStroke = lerp(height, tall(6, 11));
  const discardW = lerp(height, [
    [FRAME_SMALL, 50],
    [FRAME_PHONE, 56],
    [FRAME_DESKTOP, 135],
  ]);
  const discardH = discardW * 1.5;
  const scatterDeg = lerp(height, tall(16, 20));
  // 位移上限 2 / 3：规格表自己的环外径（126 / 281）和弃牌尺寸算下来，环内沿到
  // 散开弃牌的几何间隙只有 1.5–3px（原型同样紧），达不到规格说的 8–12px；
  // 各减 1px 换一点余量，保证「环不压弃牌堆」
  const scatterShift = lerp(height, tall(2, 3));

  const pileBackW = lerp(height, [
    [FRAME_SMALL, 35],
    [FRAME_PHONE, 44],
    [FRAME_DESKTOP, 108],
  ]);
  const pileBackH = pileBackW * 1.5;
  const hintGap = lerp(height, tall(4, 10));

  const handCardW = lerp(height, [
    [FRAME_SMALL, 78],
    [FRAME_PHONE, 90],
    [FRAME_DESKTOP, 136],
  ]);
  const handCardH = handCardW * 1.5;
  const handLift = lerp(height, [
    [FRAME_SMALL, 26],
    [FRAME_PHONE, 28],
    [FRAME_DESKTOP, 36],
  ]);
  const handCut = lerp(height, tall(0.25, 0.15));
  const actionGap = lerp(height, tall(3, 6));

  // ===== 侧边座位槽与侧边座位块高 =====
  // 块顶按框高取（px），侧边块高容四行文本（头像 + 昵称 + 手牌数 + 两行徽章），
  // 但不超过与相邻槽的间隙（减 4px）、也不压着手牌可见区（减 2px）——
  // 紧凑视口由间隙决定，只容三行
  const sideUpperY = lerp(height, [
    [FRAME_SMALL, 0.22],
    [FRAME_PHONE, 0.23],
    [FRAME_DESKTOP, 0.28],
  ]);
  const sideLowerY = lerp(height, tall(0.46, 0.5));
  const sideSlotTop = [
    Math.round(height * sideUpperY),
    Math.round(height * sideLowerY),
  ] as const;
  const avatarBox = avatar + 4;
  const fourLineH =
    avatarBox + seatGap + 4 * seatLine + seatPadV * 2 + seatBorder;
  const sideBlockW = 96;

  // ===== 手牌 =====
  // 手牌扇形容器的顶边：未抬起的牌的顶边（HandRow 的扇形容器放这里，
  // handFan 输出的 left / top 都以容器左上角为原点）
  const handFanTop = height - handCardH * (1 - handCut);
  // 手牌可见区顶：可出的牌抬起后，中间那张露出屏幕的部分的顶
  const handTop = handFanTop - handLift;
  const handLeftMin = 12 + mySeatW + 6;
  const handMaxW = Math.min(0.86 * width, width - handLeftMin - 8);

  const sideBlockH = Math.floor(
    Math.min(
      fourLineH,
      height * sideLowerY - height * sideUpperY - 4,
      handTop - height * sideLowerY - 2,
    ),
  );

  // ===== 牌背扇 =====
  // 预留区域不小于 opponentFan 的真实上界（#28 实测旧公式差 1–4px）：直接取
  // 它按半角上限（张数 ≥4 就到顶）算的区域上界 fanBounds，向上取整只放不小；
  // 伸出量扣除扇根塞进座位块的 FAN_TUCK px（SeatLayer 摆扇用同一个值）
  const fanBound = fanBounds(backW);
  const backsReach = Math.ceil(fanBound.reach) - FAN_TUCK;
  const backsHalfSpan = Math.ceil(fanBound.halfSpan);

  // ===== 方向环与摸牌堆 =====
  const ringCx = width / 2;
  const ringCy = Math.round(
    height *
      lerp(height, [
        [FRAME_SMALL, 0.41],
        [FRAME_PHONE, 0.42],
        [FRAME_DESKTOP, 0.46],
      ]),
  );
  const actionTop = ringCy + ringSize / 2 + actionGap;
  const pileCx = Math.round(width * lerp(height, tall(0.66, 0.69)));
  const pileRegionW = Math.max(pileBackW + 9, lerp(height, tall(104, 140)));

  // ===== 座位槽分配 =====
  const placements = seatPlacements(opponentCount, direction);

  const slotRect = (side: TableSeatSide, index: number): TableRect => {
    if (side === "top") {
      return {
        left: width * topSeatX[index] - topBlockW / 2,
        top: 4,
        width: topBlockW,
        height: topBlockH,
      };
    }
    return {
      left: side === "left" ? 8 : width - 8 - sideBlockW,
      top: sideSlotTop[index],
      width: sideBlockW,
      height: sideBlockH,
    };
  };
  const slotBacks = (side: TableSeatSide, index: number): TableRect => {
    if (side === "top") {
      return {
        left: width * topSeatX[index] - backsHalfSpan,
        top: 4 + topBlockH,
        width: backsHalfSpan * 2,
        height: backsReach,
      };
    }
    const rect = slotRect(side, index);
    const cy = rect.top + sideBlockH / 2;
    return {
      left: side === "left" ? rect.left + sideBlockW : rect.left - backsReach,
      top: cy - backsHalfSpan,
      width: backsReach,
      height: backsHalfSpan * 2,
    };
  };

  const seatSlots = placements
    .slice(0, opponentCount)
    .map(({ side, index }): TableSeatSlot => ({
      side,
      index,
      rect: slotRect(side, index),
      backs: slotBacks(side, index),
    }));

  // ===== 区域 =====
  const mySeat: TableRect = {
    left: 12,
    top: height - 8 - mySeatH,
    width: mySeatW,
    height: mySeatH,
  };
  const ring: TableRect = {
    left: ringCx - ringSize / 2,
    top: ringCy - ringSize / 2,
    width: ringSize,
    height: ringSize,
  };
  const pileTop = 4 + topBlockH + backsReach + 4;
  const drawPile: TableRect = {
    left: pileCx - pileRegionW / 2,
    top: pileTop,
    width: pileRegionW,
    height: actionTop - 4 - pileTop,
  };
  const handCx = Math.round(handLeftMin + handMaxW / 2);
  const hand: TableRect = {
    left: handCx - handMaxW / 2,
    top: handTop,
    width: handMaxW,
    height: height - handTop,
  };
  // 操作区：以手牌中心 x 居中，两侧不越过左右座位块加牌背扇再留 4px
  const actionLeftBound = 8 + sideBlockW + backsReach + 4;
  const actionRightBound = width - 8 - sideBlockW - backsReach - 4;
  const actionHalf = Math.min(
    handCx - actionLeftBound,
    actionRightBound - handCx,
  );
  const actionArea: TableRect = {
    left: handCx - actionHalf,
    top: actionTop,
    width: actionHalf * 2,
    height: handTop - actionTop,
  };
  const menu: TableRect = {
    left: edge,
    top: edge,
    width: menuSize,
    height: menuSize,
  };
  const recentActions: TableRect = {
    left: edge,
    top: edge + menuSize + recentGap,
    // 宽到顶部 30% 槽的左缘减 4px 为止
    width: width * topSeatX[0] - topBlockW / 2 - 4 - edge,
    height: (smallFont + 4) * 2 + 2,
  };

  // ===== 开关组（#45：音乐 / 音效两个开关） =====
  // 两个按钮与菜单按钮同尺寸、间距 4px（组件侧 SoundToggles.module.css 的
  // gap 与此一致，矩形宽已含间距）；默认贴右上角（与菜单按钮同边距），
  // 与任何座位槽相交就改放菜单按钮右侧（规格「挡到座位块就改放左上角
  // 菜单按钮旁」）。回退位与最近动作区在竖直方向错开（按钮底 ≤ edge +
  // menuSize < recentActions 顶），不会压到提示与最近动作。
  const togglesGap = 4;
  const togglesGroupW = menuSize * 2 + togglesGap;
  const togglesAtTopRight: TableRect = {
    left: width - edge - togglesGroupW,
    top: edge,
    width: togglesGroupW,
    height: menuSize,
  };
  const togglesByMenu: TableRect = {
    left: edge + menuSize + togglesGap,
    top: edge,
    width: togglesGroupW,
    height: menuSize,
  };
  const soundToggles = seatSlots.some((slot) =>
    rectsIntersect(togglesAtTopRight, slot.rect),
  )
    ? togglesByMenu
    : togglesAtTopRight;

  return {
    seatSlots,
    mySeat,
    ring,
    drawPile,
    hand,
    actionArea,
    menu,
    recentActions,
    soundToggles,
    metrics: {
      width,
      height,
      edge,
      menuSize,
      recentGap,
      recentLine: smallFont + 4,
      smallFont,
      hintFont,
      avatar,
      seatLine,
      seatGap,
      seatPadV,
      seatBorder,
      backW,
      backH,
      topSeatY: 4,
      topSeatX,
      topBlockW,
      topBlockH,
      sideSeatX: 8,
      sideSlotTop,
      sideBlockW,
      sideBlockH,
      mySeatX: 12,
      mySeatBottom: 8,
      mySeatW,
      mySeatH,
      ringCx,
      ringCy,
      ringSize,
      ringStroke,
      discardW,
      discardH,
      scatterDeg,
      scatterShift,
      pileCx,
      pileBackW,
      pileBackH,
      pileRegionW,
      hintGap,
      handCardW,
      handCardH,
      handLift,
      handCut,
      handStepRatio: 0.64,
      handMaxStepDeg: 3.5,
      handMaxAngleDeg: 42,
      handWidthFraction: 0.86,
      handLeftMin,
      handMaxW,
      handCx,
      handTop,
      handFanTop,
      actionGap,
      backsReach,
      backsHalfSpan,
    },
  };
}
