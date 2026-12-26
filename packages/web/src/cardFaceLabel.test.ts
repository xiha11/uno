import { describe, expect, it } from "vitest";
import type { Card, Color } from "@uno/client-core";
import { cardFaceLabel } from "./cardFaceLabel";

// 牌面样本：id 只要非空即可，标签只看牌面和颜色。
const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const red0: Card = { id: "red-0-1", kind: "number", color: "red", value: 0 };
const blueSkip: Card = { id: "blue-skip-1", kind: "skip", color: "blue" };
const greenReverse: Card = {
  id: "green-reverse-1",
  kind: "reverse",
  color: "green",
};
const yellowDrawTwo: Card = {
  id: "yellow-draw_two-1",
  kind: "draw_two",
  color: "yellow",
};
const wild: Card = { id: "wild-1", kind: "wild" };
const wildDrawFour: Card = { id: "wild_draw_four-1", kind: "wild_draw_four" };

describe("卡面的无障碍标签", () => {
  it("数字牌读颜色和数字", () => {
    expect(cardFaceLabel(red5)).toBe("红色 5");
    expect(cardFaceLabel(red0)).toBe("红色 0");
  });

  it("跳过牌读颜色和跳过", () => {
    expect(cardFaceLabel(blueSkip)).toBe("蓝色 跳过");
  });

  it("反转牌读颜色和反转", () => {
    expect(cardFaceLabel(greenReverse)).toBe("绿色 反转");
  });

  it("+2 读颜色和 +2", () => {
    expect(cardFaceLabel(yellowDrawTwo)).toBe("黄色 +2");
  });

  it("万能牌读万能牌", () => {
    expect(cardFaceLabel(wild)).toBe("万能牌");
    expect(cardFaceLabel(wild)).not.toContain("当前颜色");
  });

  it("+4 读 +4", () => {
    expect(cardFaceLabel(wildDrawFour)).toBe("+4");
    expect(cardFaceLabel(wildDrawFour)).not.toContain("当前颜色");
  });

  it("万能牌带当前颜色时标签含该颜色", () => {
    expect(cardFaceLabel(wild, "green")).toBe("万能牌（当前颜色：绿色）");
  });

  it("+4 带当前颜色时标签含该颜色", () => {
    expect(cardFaceLabel(wildDrawFour, "red")).toBe("+4（当前颜色：红色）");
  });

  it("有颜色的牌忽略当前颜色", () => {
    expect(cardFaceLabel(red5, "blue" satisfies Color)).toBe("红色 5");
    expect(cardFaceLabel(blueSkip, "red" satisfies Color)).toBe("蓝色 跳过");
  });

  it("四种颜色的数字牌各读各的颜色", () => {
    const cards: Card[] = [
      { id: "red-1-1", kind: "number", color: "red", value: 1 },
      { id: "yellow-2-1", kind: "number", color: "yellow", value: 2 },
      { id: "green-3-1", kind: "number", color: "green", value: 3 },
      { id: "blue-4-1", kind: "number", color: "blue", value: 4 },
    ];
    expect(cardFaceLabel(cards[0])).toBe("红色 1");
    expect(cardFaceLabel(cards[1])).toBe("黄色 2");
    expect(cardFaceLabel(cards[2])).toBe("绿色 3");
    expect(cardFaceLabel(cards[3])).toBe("蓝色 4");
  });
});
