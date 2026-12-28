import { describe, expect, it } from "vitest";
import type { Card, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";
import type { PendingSound } from "./pendingSound";
import { batchShiftMs, shiftBatch } from "./soundPlayer";

// #40 出牌复合音与同一批事件合成规则的接缝：清单 #3–#8、#11 在对应事件下
// 恰好一条待播；锚点并入（被跳过 / 方向反转 / 手牌轮换不各响各的）；罚摸
// 连响（锚点 +150ms 起、每 80ms 一下、封顶 8 下）；叠加的音高逐级升高且
// 封顶；开局批只出一条发牌；单独到达的摸牌延迟 0；两批最小间隔的纯函数。
// 期望值全部用规格的字面量（400 / 150 / 80 / 8、半音 0/1/2/12），不引用
// 实现常量推导。播放器的两条跨调度状态（上限 8、最小间隔 120）没有
// node 环境的自动化测试，纯函数 batchShiftMs 在这里测。

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const red0: Card = { id: "red-0-1", kind: "number", color: "red", value: 0 };
const redSkip: Card = { id: "red-skip-1", kind: "skip", color: "red" };
const redReverse: Card = { id: "red-reverse-1", kind: "reverse", color: "red" };
const redDrawTwo: Card = {
  id: "red-draw-two-1",
  kind: "draw_two",
  color: "red",
};
const wild: Card = { id: "wild-1", kind: "wild" };
const wildDrawFour: Card = { id: "wild-draw-four-1", kind: "wild_draw_four" };

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};

/** 出一张牌；叠加出牌带 stacked 与累计要摸张数 */
function played(
  card: Card,
  extra?: { stacked: true; drawCount: number },
): MatchEvent {
  return { type: "played", playerId: "p1", card, ...extra };
}
const skippedP1: MatchEvent = { type: "skipped", playerId: "p1" };
const reversed: MatchEvent = {
  type: "direction_reversed",
  direction: "backward",
};
const handsRotated: MatchEvent = {
  type: "hands_rotated",
  direction: "backward",
};
const drew = (count: number): MatchEvent => ({
  type: "drew",
  playerId: "p2",
  count,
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

/** 叠加出牌那一声的音高（中性随机下抖动为 0，输出就是规则给的偏移） */
function stackedPitch(card: Card, drawCount: number): number {
  const result = sounds([played(card, { stacked: true, drawCount })]);
  expect(result).toHaveLength(1);
  return result[0].pitchSemitones;
}

describe("清单 #3–#8：每种牌的出牌恰好一条复合音", () => {
  it("出跳过：cardPlaySkip 一条，延迟 400，不压音乐", () => {
    const result = sounds([played(redSkip)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlaySkip");
    expect(result[0].delayMs).toBe(400);
    expect(result[0].duckMusic).toBe(false);
  });

  it("出反转：cardPlayReverse 一条", () => {
    const result = sounds([played(redReverse)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayReverse");
  });

  it("出 +2：cardPlayDrawTwo 一条", () => {
    const result = sounds([played(redDrawTwo)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayDrawTwo");
  });

  it("出万能牌：cardPlayWild 一条", () => {
    const result = sounds([played(wild)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayWild");
  });

  it("出 +4：cardPlayDrawFour 一条", () => {
    const result = sounds([played(wildDrawFour)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayDrawFour");
  });

  it("叠加打出 +2 走「两下轻点」底的叠加条目", () => {
    const result = sounds([
      played(redDrawTwo, { stacked: true, drawCount: 4 }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayStackedTwo");
  });

  it("叠加打出 +4 走「沉重四下」底的叠加条目，与叠加 +2 的条目不同", () => {
    const two = sounds([played(redDrawTwo, { stacked: true, drawCount: 6 })]);
    const four = sounds([
      played(wildDrawFour, { stacked: true, drawCount: 8 }),
    ]);
    expect(four).toHaveLength(1);
    expect(four[0].id).toBe("cardPlayStackedFour");
    expect(four[0].id).not.toBe(two[0].id);
  });

  it("摸牌：cardDraw 一条（清单 #11，#41 再补变体）", () => {
    const result = sounds([drew(1)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardDraw");
  });
});

describe("锚点并入：跟在出牌后面的效果事件不各响各的", () => {
  it("出跳过 + 被跳过同一批：只出带「唰」的那一条", () => {
    const result = sounds([played(redSkip), skippedP1]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlaySkip");
  });

  it("出反转 + 方向反转同一批：只出带「咻」的那一条", () => {
    const result = sounds([played(redReverse), reversed]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayReverse");
  });

  it("出数字 0 + 手牌轮换同一批：并入一条轮换复合音（#41）", () => {
    const result = sounds([played(red0), handsRotated]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayRotate");
  });

  it("效果事件并入它前面最近的一条出牌：两张出牌中间夹的被跳过并入第一张，不单独响", () => {
    // [跳过 A, 被跳过 B, +4 C]：被跳过跟在 A 后面、并进 A 的复合音；
    // 只输出 A 与 C 两条（并入判定不用整批最后一条出牌的下标）
    const result = sounds([played(redSkip), skippedP1, played(wildDrawFour)]);
    expect(result.map((sound) => sound.id)).toEqual([
      "cardPlaySkip",
      "cardPlayDrawFour",
    ]);
  });
});

describe("罚摸连响：锚点 +150ms 起、每 80ms 一下、封顶 8 下", () => {
  it("锚点后罚摸 2 张：两条摸牌，延迟 550、630（400+150、400+150+80）", () => {
    const result = sounds([played(redDrawTwo), drew(2)]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["cardPlayDrawTwo", 400],
      ["cardDraw", 550],
      ["cardDraw", 630],
    ]);
  });

  it("罚摸 12 张封顶 8 下：恰好 8 条，间隔 80 毫秒", () => {
    const result = sounds([played(wild), drew(12)]);
    const draws = result.filter((sound) => sound.id === "cardDraw");
    expect(draws).toHaveLength(8);
    expect(draws.map((sound) => sound.delayMs)).toEqual([
      550, 630, 710, 790, 870, 950, 1030, 1110,
    ]);
  });

  it("锚点 = 这批里最后一条出牌事件：连响跟在第二张之后", () => {
    const result = sounds([played(red5), played(wildDrawFour), drew(1)]);
    expect(result.map((sound) => sound.delayMs)).toEqual([400, 400, 550]);
  });

  it("每条罚摸的锚点是它前面最近的一条出牌：两张出牌各带一条罚摸时各从自己锚点后 150 毫秒起响", () => {
    // [红5, 摸1, +4, 摸2]：摸1 在红5 之后（550 起），摸2 在 +4 之后（550、630 起）——
    // 摸1 不因为整批最后一条出牌是 +4 而被挤回延迟 0；输出按出牌段在前、
    // 罚摸段在后的既有顺序
    const result = sounds([
      played(red5),
      drew(1),
      played(wildDrawFour),
      drew(2),
    ]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["cardPlayNumber", 400],
      ["cardPlayDrawFour", 400],
      ["cardDraw", 550],
      ["cardDraw", 550],
      ["cardDraw", 630],
    ]);
  });
});

describe("叠加的音高：累计每多 2 张升半音，12 半音封顶", () => {
  it("+2 链累计 2、4、6 张：0、1、2 个半音逐级升高", () => {
    expect(stackedPitch(redDrawTwo, 2)).toBe(0);
    expect(stackedPitch(redDrawTwo, 4)).toBe(1);
    expect(stackedPitch(redDrawTwo, 6)).toBe(2);
  });

  it("+4 叠加同样适用：累计 4 → 0、8 → 2", () => {
    expect(stackedPitch(wildDrawFour, 4)).toBe(0);
    expect(stackedPitch(wildDrawFour, 8)).toBe(2);
  });

  it("到上限不再升：累计 26、40 张都是 +12 半音", () => {
    expect(stackedPitch(redDrawTwo, 26)).toBe(12);
    expect(stackedPitch(redDrawTwo, 40)).toBe(12);
  });

  it("普通（不带 stacked）出牌不升音高", () => {
    const result = sounds([played(redDrawTwo)]);
    expect(result[0].pitchSemitones).toBe(0);
  });
});

describe("开局批与单独到达的摸牌", () => {
  it("开局批只出一条发牌：首张跳过与其效果事件都不另响", () => {
    const result = matchSounds({
      processedEvents: [],
      latestEvents: [started, played(redSkip), skippedP1],
      linkState: CONNECTED,
      soundEffectEnabled: true,
      meId: "p1",
      random: NEUTRAL_RANDOM,
    });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardDeal");
  });

  it("没有锚点：单独到达的摸牌延迟 0，按 count 展开成连续几下", () => {
    const result = sounds([drew(3)]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["cardDraw", 0],
      ["cardDraw", 80],
      ["cardDraw", 160],
    ]);
  });
});

describe("两批最小间隔的纯函数 batchShiftMs", () => {
  it("上一批起响后满 120 毫秒：不再推（返回 0）", () => {
    expect(batchShiftMs(1000, 1120)).toBe(0);
    expect(batchShiftMs(1000, 5000)).toBe(0);
  });

  it("不足 120 毫秒：推到正好满 120", () => {
    expect(batchShiftMs(1000, 1000)).toBe(120);
    expect(batchShiftMs(1000, 1090)).toBe(30);
  });
});

describe("整批平移 shiftBatch：批内每条加同一平移量并按有效起播时刻排序", () => {
  const base = (
    delayMs: number,
    id: PendingSound["id"] = "cardDraw",
  ): PendingSound => ({
    id,
    delayMs,
    variantIndex: 0,
    pitchSemitones: 0,
    pan: 0,
    volumeDb: 0,
    fromMe: true,
    duckMusic: false,
  });

  it("每条都加同一个平移量（不只第一条）：批内相对延迟不变", () => {
    const shifted = shiftBatch([base(400, "cardPlayNumber"), base(550)], 90);
    expect(shifted.map((sound) => sound.delayMs)).toEqual([490, 640]);
  });

  it("平移后按有效起播时刻升序排（提醒音排后、罚摸连响保持相对顺序）", () => {
    const shifted = shiftBatch(
      [
        base(1200, "promptMyTurn"),
        base(400, "cardPlayNumber"),
        base(550),
        base(630),
      ],
      0,
    );
    expect(shifted.map((sound) => sound.delayMs)).toEqual([
      400, 550, 630, 1200,
    ]);
    expect(shifted.map((sound) => sound.id)).toEqual([
      "cardPlayNumber",
      "cardDraw",
      "cardDraw",
      "promptMyTurn",
    ]);
  });

  it("平移量 0 也排序；入参不修改（返回新数组）", () => {
    const original = [base(630), base(400, "cardPlayNumber")];
    const snapshot = original.map((sound) => ({ ...sound }));
    const shifted = shiftBatch(original, 0);
    expect(shifted.map((sound) => sound.delayMs)).toEqual([400, 630]);
    expect(original).toEqual(snapshot);
  });
});
