import { describe, expect, it } from "vitest";
import type { Card, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds, type MatchSoundsInput } from "./matchSounds";
import type { MatchView } from "@uno/client-core";
import { applyRichness } from "./matchSounds.variety";
import type { PendingSound } from "./pendingSound";

// #39 丰富度机制的接缝：变体随机、音高/音量抖动、我的/对手视角、座位声像。
// 随机源注入（MatchSoundsInput.random），固定种子输出确定；「±4%」「±1.5dB」
// 这类界按规格的语义独立表达（换算回频率比、用字面量），不引用实现常量。

/** 确定性随机源（mulberry32）：同一seed同一序列，测试可复现 */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};

function playedBy(playerId: string, cardId: string): MatchEvent {
  return {
    type: "played",
    playerId,
    card: { id: cardId, kind: "number", color: "red", value: 5 },
  };
}

const CONNECTED: RoomLinkState = "connected";

/** 便捷入参：已处理 → 最新，我是 p1；random 可换成测试自己的序列 */
function input(
  processedEvents: ReadonlyArray<MatchEvent>,
  latestEvents: ReadonlyArray<MatchEvent>,
  overrides?: Partial<MatchSoundsInput>,
): MatchSoundsInput {
  return {
    processedEvents,
    latestEvents,
    linkState: CONNECTED,
    soundEffectEnabled: true,
    meId: "p1",
    random: seededRandom(42),
    ...overrides,
  };
}

/** 出数字牌的一条待播（我的红 5，随机源可指定） */
function playedNumberSound(random: () => number): PendingSound {
  const sounds = matchSounds(
    input([started], [started, playedBy("p1", "red-5-1")], { random }),
  );
  expect(sounds).toHaveLength(1);
  return sounds[0];
}

/** 抖动界的基准待播项：音高、音量全零，抖动量就是输出与它的差 */
const BASE_SOUND: PendingSound = {
  id: "cardPlayNumber",
  delayMs: 400,
  variantIndex: 0,
  pitchSemitones: 0,
  pan: 0,
  volumeDb: 0,
  fromMe: true,
  duckMusic: false,
};

describe("随机源注入与确定性", () => {
  it("给同一段随机序列，输出确定（两次独立实例逐项相等）", () => {
    const first = matchSounds(
      input([started], [started, playedBy("p2", "red-5-1")], {
        random: seededRandom(7),
      }),
    );
    const second = matchSounds(
      input([started], [started, playedBy("p2", "red-5-1")], {
        random: seededRandom(7),
      }),
    );
    expect(first).toEqual(second);
  });

  it("随机值恒 0.5 时：变体取正中下标 2，音高与音量抖动为 0", () => {
    // floor(0.5 × 4) = 2；(2×0.5 − 1) = 0 —— 期望值可从序列直接推得
    const sound = playedNumberSound(() => 0.5);
    expect(sound.variantIndex).toBe(2);
    expect(sound.pitchSemitones).toBe(0);
    // 音量 = 我的基准（+1.5dB，比对手响 3dB）+ 抖动 0
    expect(sound.volumeDb).toBe(1.5);
  });
});

describe("变体：连续取 100 次，4 个变体都出现过", () => {
  it("一批 100 张数字牌（随机源 mulberry32(42)），variantIndex 覆盖 0–3", () => {
    const batch: MatchEvent[] = [];
    for (let i = 0; i < 100; i += 1) {
      batch.push(playedBy("p2", `red-5-${i}`));
    }
    const sounds = matchSounds(input([started], [started, ...batch]));
    expect(sounds).toHaveLength(100);
    expect(new Set(sounds.map((sound) => sound.variantIndex))).toEqual(
      new Set([0, 1, 2, 3]),
    );
  });
});

describe("音高抖动：换算回频率比不超过 ±4%，且确实在抖", () => {
  it("随机值 0.99：接近 +4% 上界但不超过", () => {
    const sound = applyRichness(BASE_SOUND, () => 0.99);
    const ratio = 2 ** (Math.abs(sound.pitchSemitones) / 12);
    expect(ratio).toBeGreaterThan(1.03);
    expect(ratio).toBeLessThanOrEqual(1.04);
  });

  it("随机值 0.01：接近 −4% 下界但不低于", () => {
    const sound = applyRichness(BASE_SOUND, () => 0.01);
    const ratio = 2 ** (Math.abs(sound.pitchSemitones) / 12);
    expect(ratio).toBeGreaterThan(1.03);
    expect(ratio).toBeLessThanOrEqual(1.04);
  });

  it("随机值 0.5：不抖（偏移为 0）", () => {
    const sound = applyRichness(BASE_SOUND, () => 0.5);
    expect(sound.pitchSemitones).toBe(0);
  });
});

describe("音量抖动：不超过 ±1.5dB，且确实在抖", () => {
  it("随机值 0.99：接近 +1.5dB 上界但不超过", () => {
    const sound = applyRichness(BASE_SOUND, () => 0.99);
    expect(sound.volumeDb).toBeGreaterThan(1.2);
    expect(sound.volumeDb).toBeLessThanOrEqual(1.5);
  });

  it("随机值 0.01：接近 −1.5dB 下界但不低于", () => {
    const sound = applyRichness(BASE_SOUND, () => 0.01);
    expect(sound.volumeDb).toBeLessThan(-1.2);
    expect(sound.volumeDb).toBeGreaterThanOrEqual(-1.5);
  });
});

describe("发牌声也过同一套丰富度机制", () => {
  it("开局发牌：只有一个变体（下标恒 0），音高音量仍按随机序列抖动", () => {
    const sounds = matchSounds(input([], [started], { random: () => 0.99 }));
    expect(sounds).toHaveLength(1);
    expect(sounds[0].id).toBe("cardDeal");
    expect(sounds[0].variantIndex).toBe(0);
    const ratio = 2 ** (Math.abs(sounds[0].pitchSemitones) / 12);
    expect(ratio).toBeGreaterThan(1.03);
    expect(sounds[0].volumeDb).toBeGreaterThan(1.2);
  });
});

// ===== 视角与声像 =====

/** 一份可用的对局视图：座位与方向从这里取（声像换算的输入） */
function matchView(overrides: Partial<MatchView> = {}): MatchView {
  return {
    phase: "awaiting_play",
    currentPlayerId: "p2",
    direction: "forward",
    currentColor: "red",
    discardTop: red5,
    drawPileCount: 10,
    hand: [],
    players: [{ playerId: "p1", isAi: false, handCount: 1 }],
    legalActions: [],
    ...overrides,
  };
}

/** 三人局的座位表：我是 p1，p2 是下家（左）、p3 是上家（右） */
const THREE_PLAYERS = [
  { playerId: "p1", isAi: false, handCount: 1 },
  { playerId: "p2", isAi: false, handCount: 1 },
  { playerId: "p3", isAi: false, handCount: 1 },
];

/** 出牌者同一事件、同一随机序列下「我出」与「对手出」的两条待播 */
function myAndOpponentSound(): [PendingSound, PendingSound] {
  const mine = matchSounds(
    input([started], [started, playedBy("p1", "red-5-1")], {
      random: seededRandom(11),
      currentMatch: matchView({ players: THREE_PLAYERS }),
    }),
  )[0];
  const opponents = matchSounds(
    input([started], [started, playedBy("p2", "red-5-1")], {
      random: seededRandom(11),
      currentMatch: matchView({ players: THREE_PLAYERS }),
    }),
  )[0];
  return [mine, opponents];
}

describe("我和对手（同一出牌事件、同一随机序列）", () => {
  it("视角标记不同：我的 fromMe=true，对手 false", () => {
    const [mine, opponents] = myAndOpponentSound();
    expect(mine.fromMe).toBe(true);
    expect(opponents.fromMe).toBe(false);
  });

  it("音量不同：恒差 3dB（我的基准 +1.5，对手 −1.5，同一抖动）", () => {
    const [mine, opponents] = myAndOpponentSound();
    expect(mine.volumeDb - opponents.volumeDb).toBeCloseTo(3, 10);
    expect(mine.volumeDb).toBeGreaterThan(0);
    expect(opponents.volumeDb).toBeLessThan(0);
  });

  it("声像不同：下家（左）−0.6，我居中 0", () => {
    const [mine, opponents] = myAndOpponentSound();
    expect(opponents.pan).toBe(-0.6);
    expect(mine.pan).toBe(0);
  });

  it("变体下标相同：两种视角共用同一组变体，只差增益与滤波", () => {
    const [mine, opponents] = myAndOpponentSound();
    expect(mine.variantIndex).toBe(opponents.variantIndex);
  });
});

describe("座位落边 → 声像", () => {
  it("三人局：下家（左）−0.6、上家（右）+0.6", () => {
    const fromLeft = matchSounds(
      input([started], [started, playedBy("p2", "red-5-1")], {
        currentMatch: matchView({ players: THREE_PLAYERS }),
      }),
    )[0];
    const fromRight = matchSounds(
      input([started], [started, playedBy("p3", "red-5-1")], {
        currentMatch: matchView({ players: THREE_PLAYERS }),
      }),
    )[0];
    expect(fromLeft.pan).toBe(-0.6);
    expect(fromRight.pan).toBe(0.6);
  });

  it("两人局：对手在对面（上），居中 0", () => {
    const sounds = matchSounds(
      input([started], [started, playedBy("p2", "red-5-1")], {
        currentMatch: matchView({
          players: [
            { playerId: "p1", isAi: false, handCount: 1 },
            { playerId: "p2", isAi: false, handCount: 1 },
          ],
        }),
      }),
    );
    expect(sounds[0].pan).toBe(0);
    expect(sounds[0].fromMe).toBe(false);
  });

  it("方向反转（backward）后落边镜像：下家落到右边 +0.6", () => {
    const sounds = matchSounds(
      input([started], [started, playedBy("p2", "red-5-1")], {
        currentMatch: matchView({
          players: THREE_PLAYERS,
          direction: "backward",
        }),
      }),
    );
    expect(sounds[0].pan).toBe(0.6);
  });

  it("对局数据尚未到达（currentMatch undefined）：对手出牌照响、居中", () => {
    const sounds = matchSounds(
      input([started], [started, playedBy("p2", "red-5-1")], {
        currentMatch: undefined,
      }),
    );
    expect(sounds).toHaveLength(1);
    expect(sounds[0].pan).toBe(0);
    expect(sounds[0].fromMe).toBe(false);
  });
});
