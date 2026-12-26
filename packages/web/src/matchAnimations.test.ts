import { describe, expect, it } from "vitest";
import type { Card, MatchEvent } from "@uno/client-core";
import { dealInDirection, incomingEvents } from "./matchAnimations";

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const blue7: Card = { id: "blue-7-1", kind: "number", color: "blue", value: 7 };

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};
const playedRed5: MatchEvent = { type: "played", playerId: "p1", card: red5 };
const drewOne: MatchEvent = { type: "drew", playerId: "p2", count: 1 };
const reversed: MatchEvent = {
  type: "direction_reversed",
  direction: "backward",
};

describe("事件列表里刚到的部分", () => {
  it("上一次为空（开局第一份快照）：返回整份列表", () => {
    const current = [started, reversed];
    expect(incomingEvents([], current)).toEqual([started, reversed]);
  });

  it("在旧列表后面追加：只返回追加的部分", () => {
    const previous = [started, playedRed5];
    const current = [started, playedRed5, drewOne];
    expect(incomingEvents(previous, current)).toEqual([drewOne]);
  });

  it("两次列表相同：没有新到的事件", () => {
    const list = [started, playedRed5];
    expect(incomingEvents(list, list)).toEqual([]);
  });

  it("列表被重置（新对局开始，新事件不接在旧列表后面）：返回整份新列表", () => {
    const previous = [started, playedRed5, drewOne];
    const newStarted: MatchEvent = {
      type: "match_started",
      openingCard: blue7,
      direction: "backward",
    };
    const current = [newStarted, reversed];
    expect(incomingEvents(previous, current)).toEqual([newStarted, reversed]);
  });

  it("同值的事件逐条对齐，重复的事件不会多算", () => {
    const playedBlue7: MatchEvent = {
      type: "played",
      playerId: "p2",
      card: blue7,
    };
    const previous = [playedRed5];
    const current = [playedRed5, drewOne, playedBlue7];
    expect(incomingEvents(previous, current)).toEqual([drewOne, playedBlue7]);
  });

  it("新列表是旧列表的前缀（值完全相同才可能）：无从分辨，返回空", () => {
    const previous = [started, reversed];
    const current = [started];
    expect(incomingEvents(previous, current)).toEqual([]);
  });

  it("不修改两份入参", () => {
    const previous = [started];
    const current = [started, drewOne];
    incomingEvents(previous, current);
    expect(previous).toEqual([started]);
    expect(current).toEqual([started, drewOne]);
  });
});

describe("出牌者方位（出牌动画滑入的方向）", () => {
  it("桌心左侧的座位：从左", () => {
    expect(dealInDirection({ xPercent: 12, yPercent: 50 })).toBe("left");
  });

  it("桌心右侧的座位：从右", () => {
    expect(dealInDirection({ xPercent: 88, yPercent: 50 })).toBe("right");
  });

  it("桌心上方的座位：从上", () => {
    expect(dealInDirection({ xPercent: 50, yPercent: 16 })).toBe("top");
  });

  it("桌心下方（我的座位）：从下", () => {
    expect(dealInDirection({ xPercent: 50, yPercent: 90 })).toBe("bottom");
  });

  it("斜方向取偏移更大的轴", () => {
    expect(dealInDirection({ xPercent: 20, yPercent: 16 })).toBe("top");
    expect(dealInDirection({ xPercent: 80, yPercent: 70 })).toBe("right");
  });
});
