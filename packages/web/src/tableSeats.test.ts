import { describe, expect, it } from "vitest";
import { computeSeatPositions } from "./tableSeats";

// 座位布局纯函数的单测：位置百分比是手算值（RX=38、RY=34），
// 我固定在正下方（x=50、y=84），其余座位按出牌方向绕椭圆均布。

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
