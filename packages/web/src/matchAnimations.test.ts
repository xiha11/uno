import { describe, expect, it } from "vitest";
import type { Card, MatchEvent } from "@uno/client-core";
import {
  dealInDirection,
  drawnCardIds,
  incomingEvents,
  startsNewMatch,
  startsNewMatchSince,
} from "./matchAnimations";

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

// 开始新对局（前端修复五）：批次里有开局事件时，上一局残留的东西
// （被拒错误等）要清掉。判定与最近动作文案的清空（appendRecentActionLines）
// 用同一个事实：match_started。
describe("是不是开始新对局的批次", () => {
  it("批次里有开局事件：是", () => {
    expect(startsNewMatch([started])).toBe(true);
    expect(startsNewMatch([playedRed5, started])).toBe(true);
  });

  it("普通批次（出牌、摸牌、跳过等）：不是", () => {
    expect(startsNewMatch([playedRed5, drewOne])).toBe(false);
  });

  it("空批次：不是", () => {
    expect(startsNewMatch([])).toBe(false);
  });
});

// 换成新一份累积列表后的判定（前端修复六）：列表一直带着本局开头的开局
// 事件，清残留的判定必须只看刚到的批次——按整份列表判断，每来一批事件
// 都会清一次（被拒提示活不过下一个人的行动）
describe("换成新一份累积列表后，刚到的批次是否开始新对局", () => {
  it("第一批（还没处理过任何事件）带开局事件：是", () => {
    expect(startsNewMatchSince(undefined, [started, playedRed5])).toBe(true);
  });

  it("之后的批次（累积列表里仍含开头的开局事件、本批新增没有）：不是", () => {
    const previous = [started, playedRed5];
    const current = [started, playedRed5, drewOne];
    expect(startsNewMatchSince(previous, current)).toBe(false);
  });

  it("累积列表换成新对局的开头（列表重置）：新批次带开局事件，是", () => {
    const previous = [started, playedRed5, drewOne];
    const restarted: MatchEvent = {
      type: "match_started",
      openingCard: blue7,
      direction: "backward",
    };
    expect(startsNewMatchSince(previous, [restarted])).toBe(true);
  });

  it("批次里没有新事件（两份列表相同）：不是", () => {
    const list = [started, playedRed5];
    expect(startsNewMatchSince(list, list)).toBe(false);
  });

  it("不修改两份入参", () => {
    const previous = [started];
    const current = [started, drewOne];
    startsNewMatchSince(previous, current);
    expect(previous).toEqual([started]);
    expect(current).toEqual([started, drewOne]);
  });
});

describe("出牌滑入的来向（按出牌者座位的边，issue #25）", () => {
  it("顶部座位的对手：从上", () => {
    expect(dealInDirection("top")).toBe("top");
  });

  it("左边座位的对手：从左", () => {
    expect(dealInDirection("left")).toBe("left");
  });

  it("右边座位的对手：从右", () => {
    expect(dealInDirection("right")).toBe("right");
  });

  it("我自己出牌：从下", () => {
    expect(dealInDirection("my")).toBe("bottom");
  });
});

// 摸牌飞入该飞哪几张：摸到的牌不能出时引擎直接结束回合，视图里的
// drawnCard 从不出现，飞入改由「我摸了牌」的事实触发——批次里有我摸牌
// （drew）的事件时，当前手牌相对上一份新进的牌就是刚摸进来的
describe("我刚摸进手牌的牌 id", () => {
  const myId = "me";
  const handBefore = [red5, blue7];
  const drawn1: Card = {
    id: "green-2-1",
    kind: "number",
    color: "green",
    value: 2,
  };
  const drawn2: Card = {
    id: "yellow-3-1",
    kind: "number",
    color: "yellow",
    value: 3,
  };
  const drewMine: MatchEvent = { type: "drew", playerId: myId, count: 1 };
  const drewMineTwo: MatchEvent = { type: "drew", playerId: myId, count: 2 };
  const drewOther: MatchEvent = { type: "drew", playerId: "p2", count: 1 };

  it("批次里有我摸牌、手牌多一张：返回新进的那张", () => {
    const after = [...handBefore, drawn1];
    expect(drawnCardIds([drewMine], myId, handBefore, after)).toEqual([
      "green-2-1",
    ]);
  });

  it("摸 N 张（accept_draw 的 count > 1）：按当前手牌顺序返回新进的几张", () => {
    const after = [red5, drawn1, blue7, drawn2];
    expect(drawnCardIds([drewMineTwo], myId, handBefore, after)).toEqual([
      "green-2-1",
      "yellow-3-1",
    ]);
  });

  it("批次里摸牌的是别人：空", () => {
    const after = [...handBefore, drawn1];
    expect(drawnCardIds([drewOther], myId, handBefore, after)).toEqual([]);
  });

  it("批次里没有摸牌事件：空", () => {
    const after = [blue7];
    expect(
      drawnCardIds([playedRed5, reversed], myId, handBefore, after),
    ).toEqual([]);
  });

  it("批次里有我摸的牌但手牌没有多出新牌：空", () => {
    expect(drawnCardIds([drewMine], myId, handBefore, handBefore)).toEqual([]);
  });

  it("批次里混着别人的出牌事件也不影响", () => {
    const after = [...handBefore, drawn1];
    expect(
      drawnCardIds([playedRed5, drewOther, drewMine], myId, handBefore, after),
    ).toEqual(["green-2-1"]);
  });

  it("不修改三份入参", () => {
    const batch = [drewMineTwo];
    const previous = [...handBefore];
    const current = [red5, drawn1, blue7, drawn2];
    drawnCardIds(batch, myId, previous, current);
    expect(batch).toEqual([drewMineTwo]);
    expect(previous).toEqual(handBefore);
    expect(current).toEqual([red5, drawn1, blue7, drawn2]);
  });
});
