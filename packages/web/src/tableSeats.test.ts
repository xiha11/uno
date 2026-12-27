import { describe, expect, it } from "vitest";
import { computeSeatPositions, narrowSeatOrder } from "./tableSeats";

// 座位布局纯函数的单测：位置百分比是手算值（RX=38、RY=34），
// 我固定在正下方（x=50、y=84），其余座位按出牌方向绕椭圆均布。
// 窄屏上方条的排列顺序（narrowSeatOrder）：不含我，从我的下家开始
// 按出牌方向依次排（与椭圆绕行次序一致）。

function assertAllDistinct(
  positions: ReadonlyArray<{ xPercent: number; yPercent: number }>,
): void {
  for (let i = 0; i < positions.length; i += 1) {
    for (let j = i + 1; j < positions.length; j += 1) {
      expect(positions[i]).not.toEqual(positions[j]);
    }
  }
}

describe("computeSeatPositions", () => {
  it("2 名玩家：2 个互不相同的位置，我在底部正中、对方在顶部正中", () => {
    const positions = computeSeatPositions(2, 0, "forward");
    expect(positions).toHaveLength(2);
    assertAllDistinct(positions);
    expect(positions[0].xPercent).toBeCloseTo(50, 6);
    expect(positions[0].yPercent).toBeCloseTo(84, 6);
    expect(positions[1].xPercent).toBeCloseTo(50, 6);
    expect(positions[1].yPercent).toBeCloseTo(16, 6);
  });

  it("3 名玩家：3 个互不相同的位置，我在底部，下家（座位 1）在左侧", () => {
    const positions = computeSeatPositions(3, 0, "forward");
    expect(positions).toHaveLength(3);
    assertAllDistinct(positions);
    expect(positions[0].xPercent).toBeCloseTo(50, 6);
    expect(positions[0].yPercent).toBeCloseTo(84, 6);
    expect(positions[1].xPercent).toBeCloseTo(17.091, 2);
    expect(positions[1].yPercent).toBeCloseTo(33, 6);
    expect(positions[2].xPercent).toBeCloseTo(82.909, 2);
    expect(positions[2].yPercent).toBeCloseTo(33, 6);
  });

  it("8 名玩家：8 个互不相同的位置，我在底部", () => {
    const positions = computeSeatPositions(8, 0, "forward");
    expect(positions).toHaveLength(8);
    assertAllDistinct(positions);
    expect(positions[0].xPercent).toBeCloseTo(50, 6);
    expect(positions[0].yPercent).toBeCloseTo(84, 6);
  });

  it("我不在座位 0 时：我的座位仍落在底部（meIndex=1）", () => {
    const positions = computeSeatPositions(3, 1, "forward");
    expect(positions).toHaveLength(3);
    assertAllDistinct(positions);
    expect(positions[1].xPercent).toBeCloseTo(50, 6);
    expect(positions[1].yPercent).toBeCloseTo(84, 6);
  });

  it("backward 与 forward 绕行方向相反：座位 1 从左侧换到右侧", () => {
    const forward = computeSeatPositions(3, 0, "forward");
    const backward = computeSeatPositions(3, 0, "backward");
    expect(backward[1].xPercent).toBeCloseTo(82.909, 2);
    expect(forward[1].xPercent).toBeCloseTo(17.091, 2);
  });
});

describe("narrowSeatOrder", () => {
  it("3 名玩家、我在座位 0：forward 从下家开始 [1, 2]，backward 反过来 [2, 1]", () => {
    expect(narrowSeatOrder(3, 0, "forward")).toEqual([1, 2]);
    expect(narrowSeatOrder(3, 0, "backward")).toEqual([2, 1]);
  });

  it("2 名玩家：只剩对方一个", () => {
    expect(narrowSeatOrder(2, 0, "forward")).toEqual([1]);
    expect(narrowSeatOrder(2, 1, "backward")).toEqual([0]);
  });

  it("8 名玩家、我在座位 3：forward 绕回我之前 [4..7, 0..2]，backward 相反", () => {
    expect(narrowSeatOrder(8, 3, "forward")).toEqual([4, 5, 6, 7, 0, 1, 2]);
    expect(narrowSeatOrder(8, 3, "backward")).toEqual([2, 1, 0, 7, 6, 5, 4]);
  });

  it("各人数与我所在座位：都不含我、覆盖其余全部座位且互不重复", () => {
    for (let playerCount = 2; playerCount <= 8; playerCount += 1) {
      for (let meIndex = 0; meIndex < playerCount; meIndex += 1) {
        for (const direction of ["forward", "backward"] as const) {
          const order = narrowSeatOrder(playerCount, meIndex, direction);
          expect(order).toHaveLength(playerCount - 1);
          expect(order).not.toContain(meIndex);
          expect(new Set(order).size).toBe(order.length);
          for (const seatIndex of order) {
            expect(seatIndex).toBeGreaterThanOrEqual(0);
            expect(seatIndex).toBeLessThan(playerCount);
          }
        }
      }
    }
  });

  it("顺序与桌面椭圆的绕行次序一致（去掉我之后的座位下标序列）", () => {
    // 椭圆从我的角度（90°）出发按角度递增（forward）绕行，去掉我之后
    // 剩余座位的绕行次序应与条内顺序相同
    const positions = computeSeatPositions(8, 0, "forward");
    const myAngle = Math.atan2(34, 0); // 我的座位在正下方（+y 方向）
    const ellipseOrder = positions
      .map((position, seatIndex) => {
        const angle = Math.atan2(
          position.yPercent - 50,
          position.xPercent - 50,
        );
        // 归一化成从我出发沿绕行方向的相对角度（0 到 2π）
        const delta =
          (((angle - myAngle) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        return { seatIndex, delta };
      })
      .filter((entry) => entry.delta > 0)
      .sort((a, b) => a.delta - b.delta)
      .map((entry) => entry.seatIndex);
    expect(narrowSeatOrder(8, 0, "forward")).toEqual(ellipseOrder);

    // backward 同上：座位按下标反向摆放（角度递减），但从我出发的条内
    // 顺序仍应与同一相对角度（0 到 2π）升序的绕行次序一致
    const backwardPositions = computeSeatPositions(8, 0, "backward");
    const ellipseOrderBackward = backwardPositions
      .map((position, seatIndex) => {
        const angle = Math.atan2(
          position.yPercent - 50,
          position.xPercent - 50,
        );
        // 归一化成从我出发沿绕行方向的相对角度（0 到 2π）
        const delta =
          (((angle - myAngle) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        return { seatIndex, delta };
      })
      .filter((entry) => entry.delta > 0)
      .sort((a, b) => a.delta - b.delta)
      .map((entry) => entry.seatIndex);
    expect(narrowSeatOrder(8, 0, "backward")).toEqual(ellipseOrderBackward);
  });
});
