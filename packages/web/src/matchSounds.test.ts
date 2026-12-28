import { describe, expect, it } from "vitest";
import type { Card, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";

// 「对局状态 → 待播音效列表」主接缝（规格 Testing Decisions）：全部触发规则
// 收在 matchSounds 一个纯函数里，断言输入 → 输出的数据。
// 本票只有清单第 1、2 项（开局发牌、出数字牌）；其余事件「暂不产生」，
// 对应的票再往表里加条目、往规则里加分支。

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const blue7: Card = { id: "blue-7-1", kind: "number", color: "blue", value: 7 };
const green9: Card = {
  id: "green-9-1",
  kind: "number",
  color: "green",
  value: 9,
};

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};
const reversed: MatchEvent = {
  type: "direction_reversed",
  direction: "backward",
};
const playedRed5: MatchEvent = { type: "played", playerId: "p1", card: red5 };
const playedBlue7: MatchEvent = { type: "played", playerId: "p2", card: blue7 };
const playedGreen9: MatchEvent = {
  type: "played",
  playerId: "p2",
  card: green9,
};
const drewOne: MatchEvent = { type: "drew", playerId: "p2", count: 1 };
const skippedP1: MatchEvent = { type: "skipped", playerId: "p1" };
const challenged: MatchEvent = {
  type: "challenged",
  challengerId: "p1",
  accusedId: "p2",
  success: false,
};
const finished: MatchEvent = {
  type: "finished",
  winnerId: "p1",
  rankings: [{ playerId: "p1", handCount: 0 }],
};

const CONNECTED: RoomLinkState = "connected";
// 中性随机值：变体取正中下标、音高/音量抖动为 0，期望值手算稳定
const NEUTRAL_RANDOM = () => 0.5;

/** 便捷入口：已处理列表 → 最新列表，连接状态默认已连接，音效开关默认开 */
function sounds(
  processedEvents: ReadonlyArray<MatchEvent>,
  latestEvents: ReadonlyArray<MatchEvent>,
  linkState: RoomLinkState = CONNECTED,
) {
  return matchSounds({
    processedEvents,
    latestEvents,
    linkState,
    sfxEnabled: true,
    meId: "p1",
    random: NEUTRAL_RANDOM,
  });
}

describe("开局发牌（清单 #1）", () => {
  it("含开局事件的那批产生一条发牌音，延迟 0，压低音乐", () => {
    expect(sounds([], [started])).toEqual([
      {
        id: "cardDeal",
        delayMs: 0,
        variantIndex: 0,
        pitchSemitones: 0,
        pan: 0,
        volumeDb: 1.5,
        fromMe: true,
        duckMusic: true,
      },
    ]);
  });

  it("开局那批只响发牌声：首张的效果事件（方向反转等）不另响", () => {
    expect(sounds([], [started, reversed])).toHaveLength(1);
  });
});

describe("出数字牌（清单 #2）", () => {
  it("数字牌的出牌事件产生一条拍落，带落定延迟，不压音乐", () => {
    expect(sounds([started], [started, playedRed5])).toEqual([
      {
        id: "cardPlayNumber",
        delayMs: 400,
        variantIndex: 2,
        pitchSemitones: 0,
        pan: 0,
        volumeDb: 1.5,
        fromMe: true,
        duckMusic: false,
      },
    ]);
  });

  it("同一批两张数字牌落地各响一声（一张牌落地是一个时刻）", () => {
    const batchSounds = sounds(
      [started],
      [started, playedRed5, playedBlue7, playedGreen9],
    );
    expect(batchSounds).toHaveLength(3);
    expect(batchSounds.every((sound) => sound.id === "cardPlayNumber")).toBe(
      true,
    );
  });
});

describe("已处理列表与重播", () => {
  it("已处理列表等于当前列表：输出为空（重连、重挂载不重播）", () => {
    const list = [started, playedRed5, drewOne];
    expect(sounds(list, list)).toEqual([]);
  });

  it("刷新、重挂载后事件没变：输出为空", () => {
    expect(sounds([started, reversed], [started, reversed])).toEqual([]);
  });
});

describe("不在清单里的事件暂不产生待播（对应票再加）", () => {
  it("摸牌、被跳过、质疑、胜负不产生待播", () => {
    expect(sounds([started], [started, drewOne])).toEqual([]);
    expect(sounds([started], [started, skippedP1])).toEqual([]);
    expect(sounds([started], [started, challenged])).toEqual([]);
    expect(sounds([started], [started, finished])).toEqual([]);
  });

  it("非数字牌的出牌（跳过、反转、+2、万能、+4）暂不产生待播（后面的票加）", () => {
    const playedSkip: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: { id: "red-skip-1", kind: "skip", color: "red" },
    };
    const playedReverse: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: { id: "red-reverse-1", kind: "reverse", color: "red" },
    };
    const playedDrawTwo: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: { id: "red-draw-two-1", kind: "draw_two", color: "red" },
    };
    const playedWild: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: { id: "wild-1", kind: "wild" },
    };
    const playedDrawFour: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: { id: "wild-draw-four-1", kind: "wild_draw_four" },
    };
    for (const played of [
      playedSkip,
      playedReverse,
      playedDrawTwo,
      playedWild,
      playedDrawFour,
    ]) {
      expect(sounds([started], [started, played])).toEqual([]);
    }
  });
});

describe("连接状态只约束提醒音，不约束事件音", () => {
  it("链路不在已连接时，数字牌出照响（提醒音尚未实现，#43 处理）", () => {
    expect(
      sounds([started], [started, playedRed5], "reconnecting"),
    ).toHaveLength(1);
  });
});

describe("纯函数边界", () => {
  it("不修改两份入参", () => {
    const processedEvents = [started];
    const latestEvents = [started, playedRed5];
    matchSounds({
      processedEvents,
      latestEvents,
      linkState: CONNECTED,
      sfxEnabled: true,
      meId: "p1",
      random: NEUTRAL_RANDOM,
    });
    expect(processedEvents).toEqual([started]);
    expect(latestEvents).toEqual([started, playedRed5]);
  });
});
