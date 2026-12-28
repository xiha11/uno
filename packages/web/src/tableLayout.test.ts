import { describe, expect, it } from "vitest";
import {
  seatSideForPlayer,
  seatSlotIndexForPlayer,
  tableLayout,
  type TableRect,
  type TableSeatSide,
} from "./tableLayout";

// 牌桌固定布局纯函数的单测（issue #25 数值表 + ticket #27 定死的取值）。
// 期望值全部按规格手算得到，不用被测函数的输出反推。
// 三个基准视口：手机横屏 844×390、小横屏 740×360、桌面 1280×720；
// 其余框高在基准之间按高度分段线性插值，两端夹紧；百分比量按框宽/框高取。
// 舍入约定（与实现一致）：ringCy / ringSize / pileCx / handCx / 侧边槽块顶
// 四舍五入，backsReach / backsHalfSpan 向上取整（预留区域取 opponentFan
// fanBounds 的真实上界），侧边座位块高向下取整，其余保留插值原值。

const PHONE = { width: 844, height: 390 } as const;
const SMALL = { width: 740, height: 360 } as const;
const DESKTOP = { width: 1280, height: 720 } as const;
const BASE_FRAMES = [PHONE, SMALL, DESKTOP] as const;

type Layout = ReturnType<typeof tableLayout>;

/** 取某个槽位（不存在时直接失败） */
function slotOf(
  layout: Layout,
  side: TableSeatSide,
  index: number,
): Layout["seatSlots"][number] {
  const slot = layout.seatSlots.find(
    (candidate) => candidate.side === side && candidate.index === index,
  );
  if (!slot) {
    throw new Error(`槽位不存在：${side}#${index}`);
  }
  return slot;
}

/** 逐字段近似比较矩形（插值浮点与手算字面量允许末位误差） */
function expectRectClose(
  rect: TableRect,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  expect(rect.left).toBeCloseTo(left, 10);
  expect(rect.top).toBeCloseTo(top, 10);
  expect(rect.width).toBeCloseTo(width, 10);
  expect(rect.height).toBeCloseTo(height, 10);
}

/** 两个矩形是否相交（共享一条边不算相交） */
function rectsIntersect(a: TableRect, b: TableRect): boolean {
  return (
    a.left < b.left + b.width &&
    b.left < a.left + a.width &&
    a.top < b.top + b.height &&
    b.top < a.top + a.height
  );
}

// 每个对手（按出牌顺序，第一项是我的下家）的落槽：[边, 边内槽序号]。
// 顶边槽序号自左而右 0..2，左右边自上而下 0..1。
const FORWARD_PLACEMENTS: Array<Array<[TableSeatSide, number]>> = [
  [["top", 1]],
  [
    ["left", 0],
    ["right", 0],
  ],
  [
    ["left", 0],
    ["top", 1],
    ["right", 0],
  ],
  [
    ["left", 0],
    ["top", 0],
    ["top", 2],
    ["right", 0],
  ],
  [
    ["left", 0],
    ["top", 0],
    ["top", 1],
    ["top", 2],
    ["right", 0],
  ],
  [
    ["left", 1],
    ["left", 0],
    ["top", 0],
    ["top", 2],
    ["right", 0],
    ["right", 1],
  ],
  [
    ["left", 1],
    ["left", 0],
    ["top", 0],
    ["top", 1],
    ["top", 2],
    ["right", 0],
    ["right", 1],
  ],
];

const BACKWARD_PLACEMENTS: Array<Array<[TableSeatSide, number]>> = [
  [["top", 1]],
  [
    ["right", 0],
    ["left", 0],
  ],
  [
    ["right", 0],
    ["top", 1],
    ["left", 0],
  ],
  [
    ["right", 0],
    ["top", 2],
    ["top", 0],
    ["left", 0],
  ],
  [
    ["right", 0],
    ["top", 2],
    ["top", 1],
    ["top", 0],
    ["left", 0],
  ],
  [
    ["right", 1],
    ["right", 0],
    ["top", 2],
    ["top", 0],
    ["left", 0],
    ["left", 1],
  ],
  [
    ["right", 1],
    ["right", 0],
    ["top", 2],
    ["top", 1],
    ["top", 0],
    ["left", 0],
    ["left", 1],
  ],
];

describe("tableLayout", () => {
  describe("三个基准视口取规格固定值", () => {
    it("844×390（手机横屏）", () => {
      const layout = tableLayout(PHONE, 7, "forward");
      const m = layout.metrics;

      // 座位块基准（规格表 844×390 列；顶部块 144×44、侧边块宽 96、我的块 89×44）
      expect(m.avatar).toBe(36);
      expect(m.seatLine).toBe(13);
      expect(m.seatGap).toBe(3);
      expect(m.seatPadV).toBe(1);
      expect(m.backW).toBe(22);
      expect(m.backH).toBe(33);
      expect(m.topSeatY).toBe(4);
      expect(m.topBlockW).toBe(144);
      expect(m.topBlockH).toBe(44);
      expect(m.sideSeatX).toBe(8);
      expect(m.sideSlotTop).toEqual([90, 179]); // round(390×23%) / round(390×46%)
      expect(m.sideBlockW).toBe(96);
      expect(m.sideBlockH).toBe(79); // min(99, 85.7, 79.35) 向下取整，只容三行
      expect(m.mySeatX).toBe(12);
      expect(m.mySeatBottom).toBe(8);
      expect(m.mySeatW).toBe(89);
      expect(m.mySeatH).toBe(44);

      // 方向环与弃牌堆
      expect(m.ringCx).toBe(422);
      expect(m.ringCy).toBe(164); // round(390×42%)
      expect(m.ringSize).toBe(126);
      expect(m.ringStroke).toBe(6);
      expect(m.discardW).toBe(56);
      expect(m.scatterDeg).toBe(16);
      expect(m.scatterShift).toBe(2);

      // 摸牌堆
      expect(m.pileCx).toBe(557); // round(844×66%)
      expect(m.pileBackW).toBe(44);
      expect(m.hintGap).toBe(4);

      // 手牌
      expect(m.handCardW).toBe(90);
      expect(m.handCardH).toBe(135);
      expect(m.handLift).toBe(28);
      expect(m.handCut).toBeCloseTo(0.25, 10);
      expect(m.handLeftMin).toBe(107); // 12 + 89 + 6
      expect(m.handMaxW).toBeCloseTo(725.84, 10); // min(844×86%, 844−107−8)
      expect(m.handCx).toBe(470); // round(107 + 725.84/2)
      expect(m.handTop).toBeCloseTo(260.75, 10); // 390 − 28 − 135×75%

      // 牌背扇（预留 ≥ opponentFan 的真实上界：伸出 = ceil(40.03) − FAN_TUCK、
      // 半宽 = ceil(27.83)，见 opponentFan.fanBounds(22)）
      expect(m.backsReach).toBe(33);
      expect(m.backsHalfSpan).toBe(28);

      // 操作区与其他
      expect(m.actionGap).toBe(3);
      expect(m.menuSize).toBe(28);
      expect(m.edge).toBe(2);
      expect(m.recentGap).toBe(6);
      expect(m.smallFont).toBe(11);
      expect(m.hintFont).toBe(12);

      // 区域矩形
      expectRectClose(layout.mySeat, 12, 338, 89, 44);
      expectRectClose(layout.ring, 359, 101, 126, 126);
      // 摸牌堆区域：宽 max(44+9, 104)，竖直 [块底+reach+4, 操作区顶−4]
      expectRectClose(layout.drawPile, 505, 85, 104, 141);
      expectRectClose(layout.hand, 107.08, 260.75, 725.84, 129.25);
      // 操作区：[环底+3, 手牌顶]，以手牌中心 x 居中，两侧让开座位块+牌背+4px
      expectRectClose(layout.actionArea, 237, 230, 466, 30.75);
      expectRectClose(layout.menu, 2, 2, 28, 28);
      expectRectClose(layout.recentActions, 2, 36, 175.2, 32);

      // 座位槽（对手 7 铺满全部 7 槽）：顶部三槽 y=4、中心 x 30%/50%/70%；
      // 左右贴边 8px、块顶 90/179
      expectRectClose(slotOf(layout, "top", 0).rect, 181.2, 4, 144, 44);
      expectRectClose(slotOf(layout, "top", 1).rect, 350, 4, 144, 44);
      expectRectClose(slotOf(layout, "top", 2).rect, 518.8, 4, 144, 44);
      expectRectClose(slotOf(layout, "left", 0).rect, 8, 90, 96, 79);
      expectRectClose(slotOf(layout, "left", 1).rect, 8, 179, 96, 79);
      expectRectClose(slotOf(layout, "right", 0).rect, 740, 90, 96, 79);
      expectRectClose(slotOf(layout, "right", 1).rect, 740, 179, 96, 79);
      // 牌背区：顶部块正下方 reach、侧边块朝桌心一侧 reach、另一维 ±halfSpan
      expectRectClose(slotOf(layout, "top", 1).backs, 394, 48, 56, 33);
      expectRectClose(slotOf(layout, "left", 0).backs, 104, 101.5, 33, 56);
      expectRectClose(slotOf(layout, "left", 1).backs, 104, 190.5, 33, 56);
      expectRectClose(slotOf(layout, "right", 0).backs, 707, 101.5, 33, 56);
    });

    it("740×360（小横屏）", () => {
      const layout = tableLayout(SMALL, 7, "forward");
      const m = layout.metrics;

      expect(m.avatar).toBe(36);
      expect(m.seatLine).toBe(13);
      expect(m.backW).toBe(22);
      expect(m.backH).toBe(33);
      expect(m.topBlockW).toBe(144);
      expect(m.topBlockH).toBe(44);
      expect(m.sideSlotTop).toEqual([79, 166]); // round(360×22%) / round(360×46%)
      expect(m.sideBlockH).toBe(78); // min(99, 82.4, 78.65) 向下取整
      expect(m.mySeatW).toBe(89);
      expect(m.mySeatH).toBe(44);
      expect(m.ringCx).toBe(370);
      expect(m.ringCy).toBe(148); // round(360×41%)
      expect(m.ringSize).toBe(126);
      expect(m.ringStroke).toBe(6);
      expect(m.discardW).toBe(50);
      expect(m.scatterDeg).toBe(16);
      expect(m.scatterShift).toBe(2);
      expect(m.pileCx).toBe(488); // round(740×66%)
      expect(m.pileBackW).toBe(35);
      expect(m.hintGap).toBe(4);
      expect(m.handCardW).toBe(78);
      expect(m.handCardH).toBe(117);
      expect(m.handLift).toBe(26);
      expect(m.handCut).toBeCloseTo(0.25, 10);
      expect(m.handMaxW).toBe(625); // min(740×86%, 740−107−8) 取后者
      expect(m.handCx).toBe(420); // round(107 + 625/2)
      expect(m.handTop).toBeCloseTo(246.25, 10); // 360 − 26 − 117×75%
      expect(m.backsReach).toBe(33);
      expect(m.backsHalfSpan).toBe(28);
      expect(m.actionGap).toBe(3);
      expect(m.menuSize).toBe(28);
      expect(m.edge).toBe(2);
      expect(m.recentGap).toBe(6);
      expect(m.smallFont).toBe(11);
      expect(m.hintFont).toBe(12);

      expectRectClose(layout.mySeat, 12, 308, 89, 44);
      expectRectClose(layout.ring, 307, 85, 126, 126);
      expectRectClose(layout.drawPile, 436, 85, 104, 125);
      expectRectClose(layout.hand, 107.5, 246.25, 625, 113.75);
      expectRectClose(layout.actionArea, 241, 214, 358, 32.25);
      expectRectClose(layout.menu, 2, 2, 28, 28);
      expectRectClose(layout.recentActions, 2, 36, 144, 32);

      expectRectClose(slotOf(layout, "top", 0).rect, 150, 4, 144, 44);
      expectRectClose(slotOf(layout, "top", 1).rect, 298, 4, 144, 44);
      expectRectClose(slotOf(layout, "top", 2).rect, 446, 4, 144, 44);
      expectRectClose(slotOf(layout, "left", 0).rect, 8, 79, 96, 78);
      expectRectClose(slotOf(layout, "left", 1).rect, 8, 166, 96, 78);
      expectRectClose(slotOf(layout, "right", 0).rect, 636, 79, 96, 78);
      expectRectClose(slotOf(layout, "right", 1).rect, 636, 166, 96, 78);
      expectRectClose(slotOf(layout, "top", 1).backs, 342, 48, 56, 33);
    });

    it("1280×720（桌面）", () => {
      const layout = tableLayout(DESKTOP, 7, "forward");
      const m = layout.metrics;

      expect(m.avatar).toBe(48);
      expect(m.seatLine).toBe(15);
      expect(m.seatGap).toBe(4);
      expect(m.seatPadV).toBe(2);
      expect(m.backW).toBe(28);
      expect(m.backH).toBe(42);
      expect(m.topBlockW).toBe(150);
      expect(m.topBlockH).toBe(66); // 桌面多一行徽章
      expect(m.sideSlotTop).toEqual([202, 360]); // round(720×28%) / round(720×50%)
      expect(m.sideBlockH).toBe(122); // 四行文本块高：(48+4)+4+4×15+2×2+2
      expect(m.mySeatW).toBe(118);
      expect(m.mySeatH).toBe(58); // 按三行算
      expect(m.ringCx).toBe(640);
      expect(m.ringCy).toBe(331); // round(720×46%)
      expect(m.ringSize).toBe(281);
      expect(m.ringStroke).toBe(11);
      expect(m.discardW).toBe(135);
      expect(m.scatterDeg).toBe(20);
      expect(m.scatterShift).toBe(3);
      expect(m.pileCx).toBe(883); // round(1280×69%)
      expect(m.pileBackW).toBe(108);
      expect(m.hintGap).toBe(10);
      expect(m.handCardW).toBe(136);
      expect(m.handCardH).toBe(204);
      expect(m.handLift).toBe(36);
      expect(m.handCut).toBeCloseTo(0.15, 10);
      expect(m.handLeftMin).toBe(136); // 12 + 118 + 6
      expect(m.handMaxW).toBeCloseTo(1100.8, 10); // min(1280×86%, 1280−136−8)
      expect(m.handCx).toBe(686); // round(136 + 1100.8/2)
      expect(m.handTop).toBeCloseTo(510.6, 10); // 720 − 36 − 204×85%
      // 牌背扇（预留 ≥ opponentFan 的真实上界：伸出 = ceil(50.67) − FAN_TUCK、
      // 半宽 = ceil(35.42)，见 opponentFan.fanBounds(28)）
      expect(m.backsReach).toBe(43);
      expect(m.backsHalfSpan).toBe(36);
      expect(m.actionGap).toBe(6);
      expect(m.menuSize).toBe(40);
      expect(m.edge).toBe(8);
      expect(m.recentGap).toBe(8);
      expect(m.smallFont).toBe(12);
      expect(m.hintFont).toBe(14);

      expectRectClose(layout.mySeat, 12, 654, 118, 58);
      expectRectClose(layout.ring, 499.5, 190.5, 281, 281);
      expectRectClose(layout.drawPile, 813, 117, 140, 356.5);
      expectRectClose(layout.hand, 135.6, 510.6, 1100.8, 209.4);
      expectRectClose(layout.actionArea, 243, 477.5, 886, 33.1);
      expectRectClose(layout.menu, 8, 8, 40, 40);
      expectRectClose(layout.recentActions, 8, 56, 297, 34);

      expectRectClose(slotOf(layout, "top", 0).rect, 309, 4, 150, 66);
      expectRectClose(slotOf(layout, "top", 1).rect, 565, 4, 150, 66);
      expectRectClose(slotOf(layout, "top", 2).rect, 821, 4, 150, 66);
      expectRectClose(slotOf(layout, "left", 0).rect, 8, 202, 96, 122);
      expectRectClose(slotOf(layout, "left", 1).rect, 8, 360, 96, 122);
      expectRectClose(slotOf(layout, "right", 0).rect, 1176, 202, 96, 122);
      expectRectClose(slotOf(layout, "right", 1).rect, 1176, 360, 96, 122);
      expectRectClose(slotOf(layout, "top", 1).backs, 604, 70, 72, 43);
      expectRectClose(slotOf(layout, "left", 0).backs, 104, 227, 43, 72);
    });
  });

  it("座位槽的位置和尺寸与对手数无关（对手 1–7）", () => {
    for (const frame of BASE_FRAMES) {
      const full = tableLayout(frame, 7, "forward");
      expect(full.seatSlots).toHaveLength(7);
      // 7 个对手铺满 7 个不同的槽
      const distinctRects = new Set(
        full.seatSlots.map((slot) => JSON.stringify(slot.rect)),
      );
      expect(distinctRects.size).toBe(7);
      for (let count = 1; count <= 7; count += 1) {
        const layout = tableLayout(frame, count, "forward");
        for (const slot of layout.seatSlots) {
          const same = slotOf(full, slot.side, slot.index);
          expect(slot.rect).toEqual(same.rect);
          expect(slot.backs).toEqual(same.backs);
        }
      }
    }
  });

  it("2 人与 8 人对局（对手 1 与 7）的顶部中间槽相同", () => {
    for (const frame of BASE_FRAMES) {
      const solo = tableLayout(frame, 1, "forward");
      expect(solo.seatSlots).toHaveLength(1);
      expect(solo.seatSlots[0].side).toBe("top");
      expect(solo.seatSlots[0].index).toBe(1);
      const full = tableLayout(frame, 7, "forward");
      expect(solo.seatSlots[0].rect).toEqual(slotOf(full, "top", 1).rect);
      // 反向时唯一的对手同样落在顶部中间槽
      const soloBackward = tableLayout(frame, 1, "backward");
      expect(soloBackward.seatSlots[0].rect).toEqual(
        slotOf(full, "top", 1).rect,
      );
    }
  });

  it("对手按出牌方向落槽（对手 1–7 × 正反向）", () => {
    for (const frame of BASE_FRAMES) {
      for (let count = 1; count <= 7; count += 1) {
        const forward = tableLayout(frame, count, "forward");
        expect(
          forward.seatSlots.map((slot) => [slot.side, slot.index]),
        ).toEqual(FORWARD_PLACEMENTS[count - 1]);
        const backward = tableLayout(frame, count, "backward");
        expect(
          backward.seatSlots.map((slot) => [slot.side, slot.index]),
        ).toEqual(BACKWARD_PLACEMENTS[count - 1]);
      }
    }
  });

  it("3 名对手时左右各一个、顶部中间一个", () => {
    const forward = tableLayout(PHONE, 3, "forward");
    expect(slotOf(forward, "left", 0)).toBeDefined();
    expect(slotOf(forward, "top", 1)).toBeDefined();
    expect(slotOf(forward, "right", 0)).toBeDefined();
    expect(forward.seatSlots).toHaveLength(3);
    const backward = tableLayout(PHONE, 3, "backward");
    expect(
      backward.seatSlots
        .map((slot) => slot.side)
        .sort()
        .join(),
    ).toBe("left,right,top");
  });

  it("所有区域两两不重叠且都在牌桌框内（对手 1–7 × 正反向）", () => {
    for (const frame of BASE_FRAMES) {
      for (let count = 1; count <= 7; count += 1) {
        for (const direction of ["forward", "backward"] as const) {
          const layout = tableLayout(frame, count, direction);
          const regions: Array<[string, TableRect]> = [
            ["我的座位块", layout.mySeat],
            ["方向环", layout.ring],
            ["摸牌堆", layout.drawPile],
            ["手牌", layout.hand],
            ["操作区", layout.actionArea],
            ["菜单", layout.menu],
            ["最近动作", layout.recentActions],
            ["开关组", layout.soundToggles],
          ];
          layout.seatSlots.forEach((slot, i) => {
            regions.push([`座位块${i}`, slot.rect]);
            regions.push([`牌背${i}`, slot.backs]);
          });
          const outOfFrame: string[] = [];
          for (const [name, rect] of regions) {
            if (
              rect.left < 0 ||
              rect.top < 0 ||
              rect.left + rect.width > frame.width ||
              rect.top + rect.height > frame.height
            ) {
              outOfFrame.push(
                `${name} 超出牌桌框 [${rect.left}, ${rect.top}, ` +
                  `${rect.width}×${rect.height}]`,
              );
            }
          }
          expect(outOfFrame).toEqual([]);
          const overlaps: string[] = [];
          for (let i = 0; i < regions.length; i += 1) {
            for (let j = i + 1; j < regions.length; j += 1) {
              if (rectsIntersect(regions[i][1], regions[j][1])) {
                overlaps.push(`${regions[i][0]} 与 ${regions[j][0]} 重叠`);
              }
            }
          }
          expect(overlaps).toEqual([]);
        }
      }
    }
  });

  it("开关组（#45）：不挡座位时默认右上角，两个按钮与菜单按钮同尺寸", () => {
    // 组宽 = 菜单按钮 × 2 + 间距 4；顶边距 = 桌边距 edge
    for (const frame of BASE_FRAMES) {
      const layout = tableLayout(frame, 1, "forward");
      const { edge, menuSize } = layout.metrics;
      const groupW = menuSize * 2 + 4;
      expectRectClose(
        layout.soundToggles,
        frame.width - edge - groupW,
        edge,
        groupW,
        menuSize,
      );
    }
    expectRectClose(
      tableLayout(PHONE, 7, "forward").soundToggles,
      782,
      2,
      60,
      28,
    );
    expectRectClose(
      tableLayout(SMALL, 7, "forward").soundToggles,
      678,
      2,
      60,
      28,
    );
    expectRectClose(
      tableLayout(DESKTOP, 7, "forward").soundToggles,
      1188,
      8,
      84,
      40,
    );
  });

  it("开关组（#45）：右上角与任何座位槽相交就落到菜单按钮旁", () => {
    // 窄框（440×390）对手 7：顶部第三槽右缘 380 已越过右上角开关组左缘 378
    const narrow = tableLayout({ width: 440, height: 390 }, 7, "forward");
    const { edge, menuSize } = narrow.metrics;
    // 回退位：菜单按钮右侧留 4px，尺寸不变
    expectRectClose(
      narrow.soundToggles,
      edge + menuSize + 4,
      edge,
      menuSize * 2 + 4,
      menuSize,
    );
    // 回退后仍不压菜单按钮和最近动作区
    expect(rectsIntersect(narrow.soundToggles, narrow.menu)).toBe(false);
    expect(rectsIntersect(narrow.soundToggles, narrow.recentActions)).toBe(
      false,
    );
    // 没有相交威胁时留在右上角：基准视口 × 对手 1–7 × 正反向全部如此
    for (const frame of BASE_FRAMES) {
      for (let count = 1; count <= 7; count += 1) {
        for (const direction of ["forward", "backward"] as const) {
          const layout = tableLayout(frame, count, direction);
          const { edge: e, menuSize: size } = layout.metrics;
          expectRectClose(
            layout.soundToggles,
            frame.width - e - (size * 2 + 4),
            e,
            size * 2 + 4,
            size,
          );
          for (const slot of layout.seatSlots) {
            expect(rectsIntersect(layout.soundToggles, slot.rect)).toBe(false);
          }
        }
      }
    }
  });

  it("框高在基准之间时按线性插值（800×375）", () => {
    const m = tableLayout({ width: 800, height: 375 }, 7, "forward").metrics;
    // 360→390 段中点：px 值取两基准的均值
    expect(m.handCardW).toBe(84); // (78+90)/2
    expect(m.handLift).toBe(27); // (26+28)/2
    expect(m.discardW).toBe(53); // (50+56)/2
    expect(m.pileBackW).toBeCloseTo(39.5, 10); // (35+44)/2
    expect(m.avatar).toBe(36);
    expect(m.ringSize).toBe(126);
    expect(m.ringStroke).toBe(6);
    expect(m.ringCy).toBe(156); // round(375 × (41%+42%)/2)
    expect(m.sideSlotTop).toEqual([84, 173]); // round(375×22.5%) / round(375×46%)
    expect(m.sideBlockH).toBe(79);
    expect(m.pileCx).toBe(528); // round(800×66%)
    expect(m.handMaxW).toBe(685); // min(800×86%, 800−107−8) 取后者
    expect(m.handCx).toBe(450); // round(107 + 685/2)
    expect(m.handTop).toBeCloseTo(253.5, 10); // 375 − 27 − 126×75%
    expect(m.backsReach).toBe(33);
    expect(m.backsHalfSpan).toBe(28);
    expect(m.actionGap).toBe(3);
    expect(m.menuSize).toBe(28);
  });

  it("框高低于 360 与高于 720 时夹紧到两端基准", () => {
    const low = tableLayout({ width: 700, height: 350 }, 7, "forward").metrics;
    expect(low.handCardW).toBe(78);
    expect(low.handLift).toBe(26);
    expect(low.discardW).toBe(50);
    expect(low.pileBackW).toBe(35);
    expect(low.avatar).toBe(36);
    expect(low.ringCy).toBe(144); // round(350×41%)
    const high = tableLayout(
      { width: 1300, height: 800 },
      7,
      "forward",
    ).metrics;
    expect(high.handCardW).toBe(136);
    expect(high.handLift).toBe(36);
    expect(high.discardW).toBe(135);
    expect(high.pileBackW).toBe(108);
    expect(high.avatar).toBe(48);
    expect(high.ringSize).toBe(281);
    expect(high.ringCy).toBe(368); // round(800×46%)
  });

  it("相同框、不同对手数与方向时手牌牌宽和手牌区域相同", () => {
    for (const frame of BASE_FRAMES) {
      const base = tableLayout(frame, 1, "forward");
      for (let count = 1; count <= 7; count += 1) {
        for (const direction of ["forward", "backward"] as const) {
          const layout = tableLayout(frame, count, direction);
          expect(layout.metrics.handCardW).toBe(base.metrics.handCardW);
          expect(layout.hand).toEqual(base.hand);
        }
      }
    }
  });

  // 出牌者是我的下家第几个 → seatSlots 下标（SeatLayer 摆座位块、
  // useMatchAnimations 认出牌者坐哪条边共用这一个换算）
  describe("seatSlotIndexForPlayer（座位下标 → seatSlots 下标）", () => {
    it("2–8 人、我在每个座位：我的下家是 0，出牌顺序第 k 个对手映射到下标 k", () => {
      for (let playerCount = 2; playerCount <= 8; playerCount += 1) {
        for (let meIndex = 0; meIndex < playerCount; meIndex += 1) {
          for (let order = 0; order < playerCount - 1; order += 1) {
            const playerIndex = (meIndex + 1 + order) % playerCount;
            expect(
              seatSlotIndexForPlayer(playerCount, meIndex, playerIndex),
            ).toBe(order);
          }
        }
      }
    });

    it("2–8 人、我在每个座位：上家（出牌顺序最后一个）映射到最后一个下标", () => {
      for (let playerCount = 2; playerCount <= 8; playerCount += 1) {
        for (let meIndex = 0; meIndex < playerCount; meIndex += 1) {
          const previous = (meIndex - 1 + playerCount) % playerCount;
          expect(seatSlotIndexForPlayer(playerCount, meIndex, previous)).toBe(
            playerCount - 2,
          );
        }
      }
    });

    it("座位顺序换算与落槽规则对上：seatSlots[换算值] 正是那个玩家", () => {
      // 反推一遍完整链路：把 seatSlots 的下标当成出牌顺序，玩家 k 坐在
      // seatSlots[seatSlotIndexForPlayer(人数, 我, k)]
      for (const frame of BASE_FRAMES) {
        for (const direction of ["forward", "backward"] as const) {
          const layout = tableLayout(frame, 5, direction);
          const meIndex = 2;
          for (let order = 0; order < 4; order += 1) {
            const playerIndex = (meIndex + 1 + order) % 5;
            expect(
              layout.seatSlots[seatSlotIndexForPlayer(5, meIndex, playerIndex)],
            ).toBe(layout.seatSlots[order]);
          }
        }
      }
    });
  });

  // 玩家下标 → 座位落在哪条边（不出矩形、不量框）：对局音效的声像与出牌
  // 滑入动画的来向用它，不必为读座位边拼退化框
  describe("seatSideForPlayer（玩家下标 → 座位落边）", () => {
    it("与 tableLayout 的 seatSlots 落边一致：2–8 人、双向、我在每个座位，出牌顺序第 k 个对手的边相同", () => {
      for (const frame of BASE_FRAMES) {
        for (let playerCount = 2; playerCount <= 8; playerCount += 1) {
          for (const direction of ["forward", "backward"] as const) {
            const layout = tableLayout(frame, playerCount - 1, direction);
            for (let meIndex = 0; meIndex < playerCount; meIndex += 1) {
              for (let order = 0; order < playerCount - 1; order += 1) {
                const playerIndex = (meIndex + 1 + order) % playerCount;
                expect(
                  seatSideForPlayer(
                    playerCount - 1,
                    meIndex,
                    playerIndex,
                    direction,
                  ),
                ).toBe(layout.seatSlots[order].side);
              }
            }
          }
        }
      }
    });

    it("我自己返回 undefined（我没有座位槽）", () => {
      expect(seatSideForPlayer(2, 0, 0, "forward")).toBeUndefined();
      expect(seatSideForPlayer(4, 2, 2, "backward")).toBeUndefined();
    });

    it("三人局我在 0：下家落左、上家落右；反向镜像后下家落右、上家落左（规格 ±0.6 声像的落边）", () => {
      expect(seatSideForPlayer(2, 0, 1, "forward")).toBe("left");
      expect(seatSideForPlayer(2, 0, 2, "forward")).toBe("right");
      expect(seatSideForPlayer(2, 0, 1, "backward")).toBe("right");
      expect(seatSideForPlayer(2, 0, 2, "backward")).toBe("left");
    });

    it("两人局：唯一的对手在对面（上边，居中）", () => {
      expect(seatSideForPlayer(1, 0, 1, "forward")).toBe("top");
      expect(seatSideForPlayer(1, 0, 1, "backward")).toBe("top");
    });
  });
});
