import { describe, expect, it } from "vitest";
import type { Card, Color, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";
import type { PendingSound } from "./pendingSound";
import { soundById } from "./soundCatalog";

// 事件音（matchSounds.eventSounds.ts）的接缝，四块合并：
// - 出牌复合音与同一批事件合成规则（#40）：清单 #3–#8、#11 在对应事件下
//   恰好一条待播；锚点并入（被跳过 / 方向反转 / 手牌轮换不各响各的）；罚摸
//   连响（锚点 +150ms 起、每 80ms 一下、封顶 8 下）；叠加的音高逐级升高且
//   封顶；开局批只出一条发牌；单独到达的摸牌延迟 0。
// - 跳牌音（#44）：played 带 jumpedIn 时出牌音换成更快更脆的 cardPlayJump，
//   不再按牌种选 #2–#7 的复合音；同批效果事件照 #40 并进这条锚点。
// - 摸牌、被跳过与换牌（#41）：清单 #11–#15 在对应事件下恰好一条待播；
//   被跳过的是我按「我」的基准音量更响；换牌我是其中一方时更响；手牌
//   轮换的声像沿出牌方向扫，与出 0 同批时并入一条复合音。
// - 指定颜色、质疑、报抓 UNO 与胜负（#42）：清单 #10、#16–#20 在对应事件
//   下恰好一条待播；四色四音；质疑按成败选条目、wild_draw_four_returned
//   不另响；质疑（不论成败）与抓 UNO 成功是罚摸连响的锚点；胜负延迟 =
//   最后那张牌的声音结束时刻 + 300ms；我是当事一方时按我的基准更响。
// 期望值全部用规格的字面量（400 / 150 / 80 / 8、±0.6、音量 ±1.5、半音
// 0/1/2/12、+7、300、1330/1110），不引用实现常量推导。播放器的两条跨调度
// 状态（上限 8、最小间隔 120）在 soundPlayer.test.ts 测。

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const red0: Card = { id: "red-0-1", kind: "number", color: "red", value: 0 };
const redSkip: Card = { id: "red-skip-1", kind: "skip", color: "red" };
const redReverse: Card = { id: "red-reverse-1", kind: "reverse", color: "red" };
const redDrawTwo: Card = {
  id: "red-draw-two-1",
  kind: "draw_two",
  color: "red",
};
const yellowDrawTwo: Card = {
  id: "yellow-draw_two-1",
  kind: "draw_two",
  color: "yellow",
};
const wild: Card = { id: "wild-1", kind: "wild" };
const wildDrawFour: Card = { id: "wild-draw-four-1", kind: "wild_draw_four" };

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};
const reversed: MatchEvent = {
  type: "direction_reversed",
  direction: "backward",
};

/** 出一张牌（我 p1）；叠加出牌带 stacked 与累计要摸张数 */
function played(
  card: Card,
  extra?: { stacked: true; drawCount: number },
): MatchEvent {
  return { type: "played", playerId: "p1", card, ...extra };
}
/** 出一张牌（指定出牌者） */
const playedBy = (playerId: string, card: Card): MatchEvent => ({
  type: "played",
  playerId,
  card,
});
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
const drew = (playerId: string, count: number): MatchEvent => ({
  type: "drew",
  playerId,
  count,
});
const noDraw = (playerId: string): MatchEvent => ({
  type: "no_draw",
  playerId,
});
const skipped = (playerId: string): MatchEvent => ({
  type: "skipped",
  playerId,
});
const handsSwapped = (
  playerId: string,
  targetPlayerId: string,
): MatchEvent => ({
  type: "hands_swapped",
  playerId,
  targetPlayerId,
});
const handsRotated = (direction: "forward" | "backward"): MatchEvent => ({
  type: "hands_rotated",
  direction,
});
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

const CONNECTED: RoomLinkState = "connected";
// 中性随机值：变体取正中下标、音高/音量抖动为 0，期望值手算稳定
const NEUTRAL_RANDOM = () => 0.5;

/** 便捷入口：已处理列表固定到开局事件之后，刚到的批次就是 latest */
function sounds(latest: MatchEvent[], meId = "p1"): PendingSound[] {
  return matchSounds({
    processedEvents: [started],
    latestEvents: [started, ...latest],
    linkState: CONNECTED,
    soundEffectEnabled: true,
    meId,
    random: NEUTRAL_RANDOM,
  });
}

/** 叠加出牌那一声的音高（中性随机下抖动为 0，输出就是规则给的偏移） */
function stackedPitch(card: Card, drawCount: number): number {
  const result = sounds([played(card, { stacked: true, drawCount })]);
  expect(result).toHaveLength(1);
  return result[0].pitchSemitones;
}

/** 恰好一条指定 id 的待播（清单里每一项在对应事件下恰好产生一条） */
function oneSound(latest: MatchEvent[], id: PendingSound["id"]): PendingSound {
  const result = sounds(latest);
  const matched = result.filter((sound) => sound.id === id);
  expect(matched).toHaveLength(1);
  return matched[0];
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
    const result = sounds([drew("p2", 1)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardDraw");
  });
});

describe("锚点并入：跟在出牌后面的效果事件不各响各的", () => {
  it("出跳过 + 被跳过同一批：只出带「唰」的那一条", () => {
    const result = sounds([played(redSkip), skipped("p1")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlaySkip");
  });

  it("出反转 + 方向反转同一批：只出带「咻」的那一条", () => {
    const result = sounds([played(redReverse), reversed]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayReverse");
  });

  it("出数字 0 + 手牌轮换同一批：并入一条轮换复合音（#41）", () => {
    const result = sounds([played(red0), handsRotated("backward")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayRotate");
  });

  it("效果事件并入它前面最近的一条出牌：两张出牌中间夹的被跳过并入第一张，不单独响", () => {
    // [跳过 A, 被跳过 B, +4 C]：被跳过跟在 A 后面、并进 A 的复合音；
    // 只输出 A 与 C 两条（并入判定不用整批最后一条出牌的下标）
    const result = sounds([
      played(redSkip),
      skipped("p1"),
      played(wildDrawFour),
    ]);
    expect(result.map((sound) => sound.id)).toEqual([
      "cardPlaySkip",
      "cardPlayDrawFour",
    ]);
  });
});

describe("罚摸连响：锚点 +150ms 起、每 80ms 一下、封顶 8 下", () => {
  it("锚点后罚摸 2 张：两条摸牌，延迟 550、630（400+150、400+150+80）", () => {
    const result = sounds([played(redDrawTwo), drew("p2", 2)]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["cardPlayDrawTwo", 400],
      ["cardDraw", 550],
      ["cardDraw", 630],
    ]);
  });

  it("罚摸 12 张封顶 8 下：恰好 8 条，间隔 80 毫秒", () => {
    const result = sounds([played(wild), drew("p2", 12)]);
    const draws = result.filter((sound) => sound.id === "cardDraw");
    expect(draws).toHaveLength(8);
    expect(draws.map((sound) => sound.delayMs)).toEqual([
      550, 630, 710, 790, 870, 950, 1030, 1110,
    ]);
  });

  it("锚点 = 这批里最后一条出牌事件：连响跟在第二张之后", () => {
    const result = sounds([played(red5), played(wildDrawFour), drew("p2", 1)]);
    expect(result.map((sound) => sound.delayMs)).toEqual([400, 400, 550]);
  });

  it("每条罚摸的锚点是它前面最近的一条出牌：两张出牌各带一条罚摸时各从自己锚点后 150 毫秒起响", () => {
    // [红5, 摸1, +4, 摸2]：摸1 在红5 之后（550 起），摸2 在 +4 之后（550、630 起）——
    // 摸1 不因为整批最后一条出牌是 +4 而被挤回延迟 0；输出按出牌段在前、
    // 罚摸段在后的既有顺序
    const result = sounds([
      played(red5),
      drew("p2", 1),
      played(wildDrawFour),
      drew("p2", 2),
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
      latestEvents: [started, played(redSkip), skipped("p1")],
      linkState: CONNECTED,
      soundEffectEnabled: true,
      meId: "p1",
      random: NEUTRAL_RANDOM,
    });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardDeal");
  });

  it("没有锚点：单独到达的摸牌延迟 0，按 count 展开成连续几下", () => {
    const result = sounds([drew("p2", 3)]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["cardDraw", 0],
      ["cardDraw", 80],
      ["cardDraw", 160],
    ]);
  });
});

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
    const result = sounds([jumpedPlay(red5), skipped("p1")]);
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

describe("清单 #11 摸牌", () => {
  it("摸一张：一条摸牌声，延迟 0（牌飞进手牌时响）", () => {
    const result = sounds([drew("p2", 1)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardDraw");
    expect(result[0].delayMs).toBe(0);
  });

  it("罚摸 4 张单独到达：4 条连响，从 0 起、间隔 80 毫秒", () => {
    const result = sounds([drew("p2", 4)]);
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["cardDraw", 0],
      ["cardDraw", 80],
      ["cardDraw", 160],
      ["cardDraw", 240],
    ]);
  });
});

describe("清单 #12 摸牌堆空", () => {
  it("无牌可摸：一条干瘪的嗒，延迟 0，且没有摸牌声", () => {
    const result = sounds([noDraw("p2")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardDrawEmpty");
    expect(result[0].delayMs).toBe(0);
    expect(result.some((sound) => sound.id === "cardDraw")).toBe(false);
  });
});

describe("清单 #13 被跳过（单独到达）", () => {
  it("同批没有出牌事件：一条「噗加闷响」，延迟 0，不压音乐", () => {
    const result = sounds([skipped("p2")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("playerSkipped");
    expect(result[0].delayMs).toBe(0);
    expect(result[0].duckMusic).toBe(false);
  });

  it("被跳过的是我：音量更高（对手 −1.5、我 +1.5，相差 3dB）", () => {
    const mine = sounds([skipped("p1")]);
    const theirs = sounds([skipped("p2")]);
    expect(mine[0].volumeDb).toBe(1.5);
    expect(theirs[0].volumeDb).toBe(-1.5);
  });

  it("带锚点的被跳过并入锚点复合音，不另响", () => {
    const result = sounds([playedBy("p1", redSkip), skipped("p2")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlaySkip");
  });
});

describe("清单 #14 7 换牌", () => {
  it("换牌事件：对调的两声咻一条待播，延迟 0（与出牌不同批），不压音乐", () => {
    const result = sounds([handsSwapped("p1", "p2")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("handsSwapped");
    expect(result[0].delayMs).toBe(0);
    expect(result[0].duckMusic).toBe(false);
  });

  it("我是其中一方（打出者或对象）时音量更高", () => {
    const asActor = sounds([handsSwapped("p1", "p2")])[0].volumeDb;
    const asTarget = sounds([handsSwapped("p2", "p1")])[0].volumeDb;
    const bystander = sounds([handsSwapped("p2", "p3")])[0].volumeDb;
    expect(asActor).toBe(1.5);
    expect(asTarget).toBe(1.5);
    expect(bystander).toBe(-1.5);
  });
});

describe("清单 #15 手牌轮换（单独到达）", () => {
  it("正向轮换单独到达：一条「呼」，延迟 0，声像从左扫到右（−0.6 → +0.6）", () => {
    const result = sounds([handsRotated("forward")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("handsRotated");
    expect(result[0].delayMs).toBe(0);
    expect(result[0].panSweep).toEqual({ from: -0.6, to: 0.6 });
    expect(result[0].duckMusic).toBe(false);
  });

  it("反向轮换的扫向相反：从右扫到左（+0.6 → −0.6）", () => {
    const result = sounds([handsRotated("backward")]);
    expect(result).toHaveLength(1);
    expect(result[0].panSweep).toEqual({ from: 0.6, to: -0.6 });
  });
});

describe("清单 #15 手牌轮换（与出 0 同批）", () => {
  it("出数字 0 与轮换同批：并入一条轮换复合音，落定延迟，声像按方向扫", () => {
    const result = sounds([playedBy("p1", red0), handsRotated("forward")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayRotate");
    expect(result[0].delayMs).toBe(400);
    expect(result[0].panSweep).toEqual({ from: -0.6, to: 0.6 });
  });

  it("反向出 0：复合音的扫向相反", () => {
    const result = sounds([playedBy("p1", red0), handsRotated("backward")]);
    expect(result).toHaveLength(1);
    expect(result[0].panSweep).toEqual({ from: 0.6, to: -0.6 });
  });

  it("未开 7/0 房规：出数字 0 只有拍落，没有轮换复合音", () => {
    const result = sounds([playedBy("p1", red0)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayNumber");
    expect(result[0].panSweep).toBeUndefined();
  });
});

describe("音效表：新条目的变体数（规格：出牌、摸牌各 4 个，其余各 2 个）", () => {
  it("摸牌 4 个变体，摸牌堆空、被跳过、换牌、轮换各 2 个", () => {
    expect(soundById("cardDraw").variants).toHaveLength(4);
    expect(soundById("cardDrawEmpty").variants).toHaveLength(2);
    expect(soundById("playerSkipped").variants).toHaveLength(2);
    expect(soundById("handsSwapped").variants).toHaveLength(2);
    expect(soundById("handsRotated").variants).toHaveLength(2);
  });
});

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
      skipped("p1"),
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
    const result = sounds([challenged(false), drew("p1", 6), skipped("p1")]);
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
