import { describe, expect, it } from "vitest";
import type { Card, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";
import type { PendingSound } from "./pendingSound";

// #44 跳牌音（清单 #9）：played 带 jumpedIn: true 时出牌音换成更快更脆的
// cardPlayJump，不再按牌种选 #2–#7 的复合音；同一批里跟着的效果事件照
// #40 的合成规则并进这条锚点（被跳过、方向反转不各响各的）；同时带
// stacked 的跳入 +2 仍按 #40 的规则按累计升半音；不带标记的出牌不受影响。
// 期望值全部用规格的字面量（延迟 400、半音 1），不引用实现常量推导。

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const redSkip: Card = { id: "red-skip-1", kind: "skip", color: "red" };
const yellowDrawTwo: Card = {
  id: "yellow-draw_two-1",
  kind: "draw_two",
  color: "yellow",
};

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};

/** 跳牌落地的出牌事件；叠加房规下跳入 +2 同时带 stacked 与累计张数 */
function jumpedPlay(
  card: Card,
  extra?: { stacked: true; drawCount: number },
): MatchEvent {
  return { type: "played", playerId: "p1", card, jumpedIn: true, ...extra };
}
const normalPlay = (card: Card): MatchEvent => ({
  type: "played",
  playerId: "p1",
  card,
});
const skippedP1: MatchEvent = { type: "skipped", playerId: "p1" };
const reversed: MatchEvent = {
  type: "direction_reversed",
  direction: "backward",
};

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

describe("清单 #9：跳牌落地响跳牌音", () => {
  it("带 jumpedIn 的数字牌出牌事件产生一条 cardPlayJump，不按牌种选拍落", () => {
    const result = sounds([jumpedPlay(red5)]);
    expect(result).toEqual([
      {
        id: "cardPlayJump",
        delayMs: 400,
        variantIndex: 1,
        pitchSemitones: 0,
        pan: 0,
        volumeDb: 1.5,
        fromMe: true,
        duckMusic: false,
      },
    ]);
  });

  it("跳过的跳牌同样响跳牌音：不选 #3 的复合音", () => {
    const result = sounds([jumpedPlay(redSkip)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayJump");
  });

  it("同时带 stacked 的跳入 +2：仍是跳牌音，且按累计升半音（4 张 → 1 半音）", () => {
    const result = sounds([
      jumpedPlay(yellowDrawTwo, { stacked: true, drawCount: 4 }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayJump");
    expect(result[0].pitchSemitones).toBe(1);
  });
});

describe("跳牌锚点：同一批的效果事件照合成规则并进来", () => {
  it("跳牌 + 被跳过同一批：只出跳牌音那一条", () => {
    const result = sounds([jumpedPlay(red5), skippedP1]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayJump");
  });

  it("跳牌 + 方向反转同一批：只出跳牌音那一条", () => {
    const result = sounds([jumpedPlay(red5), reversed]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayJump");
  });
});

describe("不带标记的出牌不受影响", () => {
  it("普通数字牌仍按牌种出拍落，普通跳过仍出 #3 复合音", () => {
    const numberSound = sounds([normalPlay(red5)]);
    expect(numberSound).toHaveLength(1);
    expect(numberSound[0].id).toBe("cardPlayNumber");
    const skipSound = sounds([normalPlay(redSkip)]);
    expect(skipSound).toHaveLength(1);
    expect(skipSound[0].id).toBe("cardPlaySkip");
  });
});
