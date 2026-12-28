import type {
  Card,
  MatchEvent,
  MatchView,
  RoomLinkState,
} from "@uno/client-core";
import { matchSounds, type MatchSoundsInput } from "./matchSounds";
import type { PendingSound } from "./pendingSound";

// 对局音效测试的共享夹具（照 README「测试缝」的 testing.ts 先例）：事件
// 夹具、入参构造、对局视图与固定随机源都在这里，只留一组名字——各测试
// 文件里同名异义的便捷入口（sounds / promptSounds / input）已删掉，统一
// 用 matchSoundsInput（整份入参）、soundsFor（整份入参直接跑）、
// soundsForBatch（已处理列表固定在开局事件之后的批次入口）。本模块只被
// 测试 import，不进产品包。

export const ME = "p1";
export const OPPONENT = "p2";

export const CONNECTED: RoomLinkState = "connected";

// 中性随机值：变体取正中下标、音高/音量抖动为 0，期望值手算稳定
export const NEUTRAL_RANDOM = () => 0.5;

/** 确定性随机源（mulberry32）：同一 seed 同一序列，测试可复现 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 常用的事件夹具：开局事件与三张数字牌（各测试自己的专用事件在测试文件里）
export const red5: Card = {
  id: "red-5-1",
  kind: "number",
  color: "red",
  value: 5,
};
export const blue7: Card = {
  id: "blue-7-1",
  kind: "number",
  color: "blue",
  value: 7,
};
export const green9: Card = {
  id: "green-9-1",
  kind: "number",
  color: "green",
  value: 9,
};

export const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};

/** 一份可用的对局视图：默认轮到对手、等待出牌；测试按需覆盖字段 */
export function matchView(overrides: Partial<MatchView> = {}): MatchView {
  return {
    phase: "awaiting_play",
    currentPlayerId: OPPONENT,
    direction: "forward",
    currentColor: "red",
    discardTop: red5,
    drawPileCount: 10,
    hand: [blue7],
    players: [
      { playerId: ME, isAi: false, handCount: 1 },
      { playerId: OPPONENT, isAi: false, handCount: 1 },
    ],
    legalActions: [],
    ...overrides,
  };
}

/** 整份入参：默认已连接、开关开、我是 p1、中性随机，逐项覆盖 */
export function matchSoundsInput(
  overrides?: Partial<MatchSoundsInput>,
): MatchSoundsInput {
  return {
    processedEvents: [],
    latestEvents: [],
    linkState: CONNECTED,
    soundEffectEnabled: true,
    meId: ME,
    random: NEUTRAL_RANDOM,
    ...overrides,
  };
}

/** 整份入参直接跑 matchSounds（提醒音等按视图 / 计时判定的用例用） */
export function soundsFor(
  overrides?: Partial<MatchSoundsInput>,
): PendingSound[] {
  return matchSounds(matchSoundsInput(overrides));
}

/** 批次入口：已处理列表固定到开局事件之后，刚到的批次就是 latest */
export function soundsForBatch(
  latest: ReadonlyArray<MatchEvent>,
  overrides?: Partial<MatchSoundsInput>,
): PendingSound[] {
  return matchSounds(
    matchSoundsInput({
      processedEvents: [started],
      latestEvents: [started, ...latest],
      ...overrides,
    }),
  );
}
