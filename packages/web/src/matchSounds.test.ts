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
    soundEffectEnabled: true,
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

  it("连接状态自己变化（事件列表不变）：不产生任何待播（含提醒）", () => {
    // 断线、重连、回到座位只改 linkState：没有刚到的事件，也没有视图变化，
    // 事件音与提醒音都不产生
    const list = [started, playedRed5];
    expect(sounds(list, list, "reconnecting")).toEqual([]);
    expect(sounds(list, list, "offline")).toEqual([]);
    expect(sounds(list, list, "resuming")).toEqual([]);
  });

  // 托管（开始与结束）不产生事件——它是快照里的布尔字段，不在服务器下发的
  // 对局事件列表里，所以「不在清单里的事件不产生待播」这条规则的输入里
  // 根本没有托管：无需（也无法）为它写一条事件级的断言。房间与系统事务
  // （进出房间、断线、重连、被移出等）同样没有对局事件，见规格「不配音」。
});

describe("不在清单里的事件暂不产生待播（对应票再加）", () => {
  it("质疑、胜负的待播在 #42 落地（各一条；细则见 matchSounds.unoSounds.test.ts）", () => {
    expect(sounds([started], [started, challenged])).toHaveLength(1);
    expect(sounds([started], [started, finished])).toHaveLength(1);
  });

  // 非数字牌的出牌（跳过、反转、+2、万能、+4）的待播在 #40 落地，
  // 断言移到 matchSounds.playSounds.test.ts（每牌种恰好一条复合音）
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
      soundEffectEnabled: true,
      meId: "p1",
      random: NEUTRAL_RANDOM,
    });
    expect(processedEvents).toEqual([started]);
    expect(latestEvents).toEqual([started, playedRed5]);
  });
});

// 音效开关对「对局状态 → 待播音效列表」的约束（#45）：开关关闭时输出为空
// （哪怕有刚到的事件），打开时照常产出。播放器侧另有门闸（soundPlayer），
// 这里测的是纯函数这层。
describe("音效开关约束待播列表", () => {
  it("开关关闭时输出为空：开局发牌也不播", () => {
    expect(
      matchSounds({
        processedEvents: [],
        latestEvents: [started],
        linkState: CONNECTED,
        soundEffectEnabled: false,
        meId: "p1",
        random: Math.random,
      }),
    ).toEqual([]);
  });

  it("开关关闭时输出为空：出牌也不播", () => {
    expect(
      matchSounds({
        processedEvents: [started],
        latestEvents: [started, playedRed5],
        linkState: CONNECTED,
        soundEffectEnabled: false,
        meId: "p1",
        random: Math.random,
      }),
    ).toEqual([]);
  });

  it("开关打开时照常产出（与既有规则一致）", () => {
    expect(
      matchSounds({
        processedEvents: [],
        latestEvents: [started],
        linkState: CONNECTED,
        soundEffectEnabled: true,
        meId: "p1",
        random: Math.random,
      }),
    ).toHaveLength(1);
    expect(
      matchSounds({
        processedEvents: [started],
        latestEvents: [started, playedRed5],
        linkState: CONNECTED,
        soundEffectEnabled: true,
        meId: "p1",
        random: Math.random,
      }),
    ).toHaveLength(1);
  });
});
