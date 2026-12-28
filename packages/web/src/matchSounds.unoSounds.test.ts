import { describe, expect, it } from "vitest";
import type { Card, Color, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";
import type { PendingSound } from "./pendingSound";
import { soundById } from "./soundCatalog";

// #42 指定颜色、质疑、报抓 UNO 与胜负的接缝：清单 #10、#16–#20 在对应事件
// 下恰好一条待播；四色四音（红最低蓝最高，间隔远大于抖动）；质疑按成败选
// 条目、wild_draw_four_returned 不另响；质疑（不论成败）与抓 UNO 成功是
// 罚摸连响的锚点（锚点排程时刻 +150ms 起、每 80ms 一下）；胜负延迟 =
// 最后那张牌的声音结束时刻 + 300ms（这批没有出牌事件时取整批事件音最晚
// 结束时刻）；我是当事一方（质疑两方、被罚的人、抓错的人）时按我的
// 基准更响，被罚的是我时升调变刺耳；清单 #16–#20 带压低标记、指定颜色
// 不带（压低名单没有它），出牌、摸牌不带（回归）。期望值用规格的字面量
// （0/2/4/6、+7、150/80、300、1330/1110），不引用实现常量推导。

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};

const colorChosen = (color: Color, playerId = "p1"): MatchEvent => ({
  type: "color_chosen",
  playerId,
  color,
});
const challenged = (
  success: boolean,
  parties?: { challengerId: string; accusedId: string },
): MatchEvent => ({
  type: "challenged",
  challengerId: parties?.challengerId ?? "p1",
  accusedId: parties?.accusedId ?? "p2",
  success,
});
const wildReturned: MatchEvent = {
  type: "wild_draw_four_returned",
  playerId: "p2",
  color: "red",
};
const unoCalled = (playerId = "p1"): MatchEvent => ({
  type: "uno_called",
  playerId,
});
const unoCaught = (playerId: string, byPlayerId: string): MatchEvent => ({
  type: "uno_caught",
  playerId,
  byPlayerId,
});
const unoCatchFailed = (byPlayerId: string): MatchEvent => ({
  type: "uno_catch_failed",
  byPlayerId,
  targetPlayerId: "p1",
});
const finished = (winnerId: string): MatchEvent => ({
  type: "finished",
  winnerId,
  rankings: [
    { playerId: winnerId, handCount: 0 },
    { playerId: winnerId === "p1" ? "p2" : "p1", handCount: 3 },
  ],
});
const playedBy = (playerId: string, card: Card): MatchEvent => ({
  type: "played",
  playerId,
  card,
});
const drew = (playerId: string, count: number): MatchEvent => ({
  type: "drew",
  playerId,
  count,
});
const skippedFor = (playerId: string): MatchEvent => ({
  type: "skipped",
  playerId,
});

const CONNECTED: RoomLinkState = "connected";
// 中性随机值：变体取正中下标、音高/音量抖动为 0，期望值手算稳定
const NEUTRAL_RANDOM = () => 0.5;

/** 便捷入口：已处理列表固定到开局事件之后，刚到的批次就是 latest */
function sounds(latest: MatchEvent[]): PendingSound[] {
  return matchSounds({
    processedEvents: [started],
    latestEvents: [started, ...latest],
    linkState: CONNECTED,
    soundEffectEnabled: true,
    meId: "p1",
    random: NEUTRAL_RANDOM,
  });
}

/** 恰好一条指定 id 的待播（清单里每一项在对应事件下恰好产生一条） */
function oneSound(latest: MatchEvent[], id: PendingSound["id"]): PendingSound {
  const result = sounds(latest);
  const matched = result.filter((sound) => sound.id === id);
  expect(matched).toHaveLength(1);
  return matched[0];
}

describe("清单 #10 指定颜色：恰好一条，四色四音红最低蓝最高", () => {
  it("四种颜色各恰好一条 colorChosen，音高红 0、黄 2、绿 4、蓝 6（间隔 2 半音，远大于 ±4% 抖动）", () => {
    const pitches = (["red", "yellow", "green", "blue"] as const).map(
      (color) => oneSound([colorChosen(color)], "colorChosen").pitchSemitones,
    );
    expect(pitches).toEqual([0, 2, 4, 6]);
    expect(pitches[0]).toBeLessThan(pitches[1]);
    expect(pitches[1]).toBeLessThan(pitches[2]);
    expect(pitches[2]).toBeLessThan(pitches[3]);
  });

  it("对手指定时同样响：也是恰好一条，按对手基准更轻", () => {
    const sound = oneSound([colorChosen("blue", "p2")], "colorChosen");
    expect(sound.fromMe).toBe(false);
    expect(sound.volumeDb).toBe(-1.5);
  });

  it("指定颜色不带压低标记（压低名单是胜负、发牌、质疑、报抓 UNO 与五类提醒音效，不含指定颜色）", () => {
    expect(oneSound([colorChosen("red")], "colorChosen").duckMusic).toBe(false);
  });
});

describe("清单 #16 质疑：一个事件按成败选条目，wild_draw_four_returned 不另响", () => {
  it("质疑成功恰好一条 challengeSuccess", () => {
    expect(oneSound([challenged(true)], "challengeSuccess").delayMs).toBe(0);
  });

  it("质疑失败恰好一条 challengeFailed", () => {
    expect(oneSound([challenged(false)], "challengeFailed").delayMs).toBe(0);
  });

  it("质疑成功批里的 wild_draw_four_returned 不产生待播：全批只有质疑一条", () => {
    const result = sounds([challenged(true), wildReturned]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("challengeSuccess");
  });

  it("我是发起者或被质疑者都按我的基准更响；双方都不是我时按对手基准", () => {
    expect(oneSound([challenged(true)], "challengeSuccess").volumeDb).toBe(1.5);
    expect(
      oneSound(
        [challenged(true, { challengerId: "p2", accusedId: "p1" })],
        "challengeSuccess",
      ).volumeDb,
    ).toBe(1.5);
    expect(
      oneSound(
        [challenged(true, { challengerId: "p2", accusedId: "p3" })],
        "challengeSuccess",
      ).volumeDb,
    ).toBe(-1.5);
  });

  it("三条目编号都是 16、试听路由列三行，变体第一层都是同一个咚文件", () => {
    const started = soundById("challengeStarted");
    const success = soundById("challengeSuccess");
    const failed = soundById("challengeFailed");
    expect(started.number).toBe(16);
    expect(success.number).toBe(16);
    expect(failed.number).toBe(16);
    const dong = "/sounds/challenge-dong.mp3";
    expect(started.variants[0]?.layers[0]?.file).toBe(dong);
    expect(success.variants[0]?.layers[0]?.file).toBe(dong);
    expect(failed.variants[0]?.layers[0]?.file).toBe(dong);
  });

  it("质疑成败都带压低标记", () => {
    expect(oneSound([challenged(true)], "challengeSuccess").duckMusic).toBe(
      true,
    );
    expect(oneSound([challenged(false)], "challengeFailed").duckMusic).toBe(
      true,
    );
  });
});

describe("清单 #17–#19 报 UNO 与抓 UNO：各恰好一条，被抓的是我更刺耳", () => {
  it("报 UNO 恰好一条 unoCalled，带压低标记", () => {
    const sound = oneSound([unoCalled()], "unoCalled");
    expect(sound.delayMs).toBe(0);
    expect(sound.duckMusic).toBe(true);
  });

  it("抓 UNO 成功恰好一条 unoCaught：被罚的是我时升调 +7 变刺耳、按我的基准", () => {
    const punishedMe = oneSound([unoCaught("p1", "p2")], "unoCaught");
    expect(punishedMe.pitchSemitones).toBe(7);
    expect(punishedMe.fromMe).toBe(true);
    expect(punishedMe.volumeDb).toBe(1.5);
  });

  it("我抓别人时同一组蜂鸣、不升调，仍按我的基准（我是当事一方）", () => {
    const iCatch = oneSound([unoCaught("p2", "p1")], "unoCaught");
    expect(iCatch.pitchSemitones).toBe(0);
    expect(iCatch.fromMe).toBe(true);
    expect(iCatch.volumeDb).toBe(1.5);
  });

  it("抓 UNO 失败恰好一条 unoCatchFailed：抓错的是我时按我的基准更响", () => {
    expect(oneSound([unoCatchFailed("p1")], "unoCatchFailed").volumeDb).toBe(
      1.5,
    );
    expect(oneSound([unoCatchFailed("p2")], "unoCatchFailed").volumeDb).toBe(
      -1.5,
    );
  });

  it("报抓 UNO 三条都带压低标记", () => {
    expect(oneSound([unoCaught("p2", "p1")], "unoCaught").duckMusic).toBe(true);
    expect(oneSound([unoCatchFailed("p2")], "unoCatchFailed").duckMusic).toBe(
      true,
    );
  });
});

describe("清单 #20 胜负：延迟 300 毫秒（相对最后一张牌的结束时刻），我赢我输不同条目", () => {
  it("这批只有胜负事件：延迟 300；我赢 matchWon、我输 matchLost", () => {
    const won = oneSound([finished("p1")], "matchWon");
    const lost = oneSound([finished("p2")], "matchLost");
    expect(won.delayMs).toBe(300);
    expect(lost.delayMs).toBe(300);
    expect(won.id).not.toBe(lost.id);
  });

  it("与最后一张牌同一批：数字牌延迟 400、时长 630，胜负在 400+630+300=1330 起播", () => {
    const result = sounds([playedBy("p1", red5), finished("p1")]);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("cardPlayNumber");
    expect(result[0].delayMs).toBe(400);
    expect(result[1].id).toBe("matchWon");
    expect(result[1].delayMs).toBe(1330);
  });

  it("延迟取这批事件音最晚结束时刻：质疑失败（440）加六下罚摸（末下 550 起、260 长）之后 300，即 1110", () => {
    const result = sounds([
      challenged(false),
      drew("p1", 6),
      skippedFor("p1"),
      finished("p2"),
    ]);
    expect(result[result.length - 1]?.id).toBe("matchLost");
    expect(result[result.length - 1]?.delayMs).toBe(1110);
  });

  it("胜负锚到最后那张牌的声音结束：出牌后跟罚摸时不再取罚摸的结束（400+630+300=1330，不是 550 起 6 下末了 + 300）", () => {
    const result = sounds([
      playedBy("p1", red5),
      drew("p1", 6),
      finished("p1"),
    ]);
    expect(result[result.length - 1]?.id).toBe("matchWon");
    expect(result[result.length - 1]?.delayMs).toBe(1330);
  });

  it("胜负带压低标记", () => {
    expect(oneSound([finished("p1")], "matchWon").duckMusic).toBe(true);
    expect(oneSound([finished("p2")], "matchLost").duckMusic).toBe(true);
  });
});

describe("罚摸连响的锚点扩展：抓 UNO 成功与质疑失败之后 150 毫秒起连响", () => {
  it("抓 UNO 成功 + 罚摸两张：蜂鸣在 0，两张摸牌 150、230（锚点延迟 0 + 150、+80）", () => {
    const result = sounds([unoCaught("p2", "p1"), drew("p2", 2)]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["unoCaught", 0],
      ["cardDraw", 150],
      ["cardDraw", 230],
    ]);
  });

  it("质疑失败 + 罚摸六张 + 被跳过：质疑音在 0，六下 150–550，被跳过照旧单独响（质疑复合音里没有唰层）", () => {
    const result = sounds([challenged(false), drew("p1", 6), skippedFor("p1")]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["challengeFailed", 0],
      ["cardDraw", 150],
      ["cardDraw", 230],
      ["cardDraw", 310],
      ["cardDraw", 390],
      ["cardDraw", 470],
      ["cardDraw", 550],
      ["playerSkipped", 0],
    ]);
  });

  it("质疑成功也是锚点：质疑音响起，+4 收回后补摸的四张从 150 毫秒起连响（不与成功音叠在 0 毫秒）", () => {
    const result = sounds([challenged(true), wildReturned, drew("p2", 4)]);
    expect(
      result.filter((sound) => sound.id === "challengeSuccess"),
    ).toHaveLength(1);
    const delays = result
      .filter((sound) => sound.id === "cardDraw")
      .map((sound) => sound.delayMs);
    expect(delays).toEqual([150, 230, 310, 390]);
  });

  it("报 UNO 不是锚点：报 UNO 音响起，窗口结算跟着的罚摸从 0 起响", () => {
    const result = sounds([unoCalled("p1"), drew("p2", 2)]);
    expect(result.filter((sound) => sound.id === "unoCalled")).toHaveLength(1);
    const delays = result
      .filter((sound) => sound.id === "cardDraw")
      .map((sound) => sound.delayMs);
    expect(delays).toEqual([0, 80]);
  });
});

describe("压低标记回归：出牌、摸牌不带（清单 #10、#16–#20 都带）", () => {
  it("出数字牌与摸牌不带压低标记", () => {
    expect(sounds([playedBy("p1", red5)])[0]?.duckMusic).toBe(false);
    expect(sounds([drew("p2", 1)])[0]?.duckMusic).toBe(false);
  });
});
