import { describe, expect, it } from "vitest";
import type { Card, MatchEvent, RoomLinkState } from "@uno/client-core";
import { matchSounds } from "./matchSounds";
import type { PendingSound } from "./pendingSound";
import { soundById } from "./soundCatalog";

// #41 摸牌、被跳过与换牌的接缝：清单 #11–#15 在对应事件下恰好一条待播；
// 摸牌单独到达时延迟 0、按张数展开（罚摸连响沿用 #40 的规则，封顶与锚点
// 起点在那里测过）；摸牌堆空一声干瘪的嗒、没有摸牌声；被跳过单独到达才
// 响、被跳过的是我按「我」的基准音量更响；换牌我是其中一方时更响；手牌
// 轮换的声像沿出牌方向扫（正向左→右、反向右→左），与出 0 同批时并入一条
// 复合音、一张牌落地仍只出一条待播。期望值用规格字面量（±0.6、延迟 0、
// 音量 ±1.5、间隔 80），不引用实现常量推导。

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const red0: Card = { id: "red-0-1", kind: "number", color: "red", value: 0 };
const redSkip: Card = { id: "red-skip-1", kind: "skip", color: "red" };

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};

const played = (playerId: string, card: Card): MatchEvent => ({
  type: "played",
  playerId,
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
    const result = sounds([played("p1", redSkip), skipped("p2")]);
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
    expect(result[0].panFrom).toBe(-0.6);
    expect(result[0].panTo).toBe(0.6);
    expect(result[0].duckMusic).toBe(false);
  });

  it("反向轮换的扫向相反：从右扫到左（+0.6 → −0.6）", () => {
    const result = sounds([handsRotated("backward")]);
    expect(result).toHaveLength(1);
    expect(result[0].panFrom).toBe(0.6);
    expect(result[0].panTo).toBe(-0.6);
  });
});

describe("清单 #15 手牌轮换（与出 0 同批）", () => {
  it("出数字 0 与轮换同批：并入一条轮换复合音，落定延迟，声像按方向扫", () => {
    const result = sounds([played("p1", red0), handsRotated("forward")]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayRotate");
    expect(result[0].delayMs).toBe(400);
    expect(result[0].panFrom).toBe(-0.6);
    expect(result[0].panTo).toBe(0.6);
  });

  it("反向出 0：复合音的扫向相反", () => {
    const result = sounds([played("p1", red0), handsRotated("backward")]);
    expect(result).toHaveLength(1);
    expect(result[0].panFrom).toBe(0.6);
    expect(result[0].panTo).toBe(-0.6);
  });

  it("未开 7/0 房规：出数字 0 只有拍落，没有轮换复合音", () => {
    const result = sounds([played("p1", red0)]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("cardPlayNumber");
    expect(result[0].panFrom).toBeUndefined();
    expect(result[0].panTo).toBeUndefined();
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
