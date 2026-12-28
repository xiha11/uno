import { describe, expect, it } from "vitest";
import type { Card, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";

// 音效开关对「对局状态 → 待播音效列表」的约束（#45）：开关关闭时输出为空
// （哪怕有刚到的事件），打开时照常产出。播放器侧另有门闸（soundPlayer），
// 这里测的是纯函数这层。

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};
const playedRed5: MatchEvent = { type: "played", playerId: "p1", card: red5 };

const CONNECTED: RoomLinkState = "connected";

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
