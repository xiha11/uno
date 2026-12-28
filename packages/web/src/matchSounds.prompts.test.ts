import { describe, expect, it } from "vitest";
import type {
  Card,
  MatchEvent,
  MatchView,
  RoomLinkState,
} from "@uno/client-core";
import { matchSounds, type MatchSoundsInput } from "./matchSounds";
import type { PendingSound } from "./pendingSound";

// #43 提醒音效（清单 B 表 21–26）的接缝：提醒音没有对应事件，靠比较
// 前后两份视图与前后两次回合计时判定——断言「输入的视图变化 → 输出的
// 待播」。期望值用规格的字面量（间隔 120、发牌声 1200、剩余 10 秒起每秒
// 一下）；滴答「变尖」只断言音高比不变尖的高，不绑定具体升调数值。
// 「不产生」的用例都带着对应「产生」的正向控制（同一组输入只差一个条件），
// 避免在没有任何提醒规则的实现上空洞通过。

const ME = "p1";
const OPPONENT = "p2";

const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const blue7: Card = { id: "blue-7-1", kind: "number", color: "blue", value: 7 };

const started: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
};

const CONNECTED: RoomLinkState = "connected";
// 中性随机值：变体取正中下标、音高/音量抖动为 0，期望值手算稳定
const NEUTRAL_RANDOM = () => 0.5;

/** 一份可用的对局视图：默认轮到对手、等待出牌；测试按需覆盖字段 */
function matchView(overrides: Partial<MatchView> = {}): MatchView {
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

/** 便捷入口：默认已连接、无刚到的事件，可逐项覆盖其余入参 */
function promptSounds(overrides?: Partial<MatchSoundsInput>): PendingSound[] {
  return matchSounds({
    processedEvents: [],
    latestEvents: [],
    linkState: CONNECTED,
    soundEffectEnabled: true,
    meId: ME,
    random: NEUTRAL_RANDOM,
    ...overrides,
  });
}

/** 视图对入口：前后两份视图（挂载后第一次的 previousMatch 是 undefined） */
function viewPairSounds(
  previousMatch: MatchView | undefined,
  currentMatch: MatchView,
  overrides?: Partial<MatchSoundsInput>,
): PendingSound[] {
  return promptSounds({ previousMatch, currentMatch, ...overrides });
}

describe("清单 21–26：对应的视图变化下恰好一条待播", () => {
  it("轮到我出牌（21）：当前玩家变成我，延迟 0", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({ currentPlayerId: ME }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("promptMyTurn");
    expect(result[0].delayMs).toBe(0);
  });

  it("开局第一手轮到我（previousMatch 为 undefined、开局批刚到）同样响（21）", () => {
    const result = viewPairSounds(
      undefined,
      matchView({ currentPlayerId: ME }),
      {
        latestEvents: [started],
      },
    );
    // 开局批带发牌声；提醒恰好一条「轮到我」
    expect(result.filter((sound) => sound.id === "promptMyTurn")).toHaveLength(
      1,
    );
  });

  it("+2/+4 指到我（22）：进入等待摸牌回应且轮到我回应", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({
        currentPlayerId: ME,
        phase: "awaiting_draw_response",
        pendingDraw: { count: 2, canChallenge: false },
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("promptDrawTargeted");
  });

  it("该报 UNO（23）：报 UNO 按钮出现（我有 UNO 要报的窗口开了）", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({
        currentPlayerId: ME,
        phase: "response_window",
        responseWindow: {
          playerId: ME,
          unoCalled: false,
          jumpIn: false,
          unoPending: true,
        },
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("promptCallUno");
  });

  it("可以抓 UNO（24）：抓 UNO 按钮出现（对手有 UNO 没报）", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({
        currentPlayerId: OPPONENT,
        phase: "response_window",
        responseWindow: {
          playerId: OPPONENT,
          unoCalled: false,
          jumpIn: false,
          unoPending: true,
        },
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("promptCatchUno");
  });

  it("可以跳牌（25）：可跳窗口开着且我能跳（「可以跳牌」提示出现）", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({
        currentPlayerId: OPPONENT,
        phase: "response_window",
        responseWindow: {
          playerId: OPPONENT,
          unoCalled: false,
          jumpIn: true,
          unoPending: false,
        },
        legalActions: [{ type: "play", cardId: blue7.id }],
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("promptJumpIn");
  });
});

describe("重挂载不重播：挂载时没有新事件就不产生提醒（规格：已处理列表的初值等于当前列表时输出为空）", () => {
  it("刷新、重挂载后事件列表没变（无开局批）、视图第一次到且轮到我：不响 promptMyTurn", () => {
    // 挂载的形状：已处理列表等于当前列表（刚到批次为空）、上一份视图还没有
    // （hook 首次运行传 undefined）、当前视图随快照第一次到达
    const result = promptSounds({
      processedEvents: [started],
      latestEvents: [started],
      previousMatch: undefined,
      currentMatch: matchView({ currentPlayerId: ME }),
    });
    expect(result).toEqual([]);
  });
});

describe("对手的机会不产生", () => {
  it("回合归对手不响轮到你；回合归我响（同一变化、只差轮到谁）", () => {
    expect(
      viewPairSounds(
        matchView({ currentPlayerId: ME }),
        matchView({ currentPlayerId: OPPONENT }),
      ),
    ).toEqual([]);
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({ currentPlayerId: ME }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("promptMyTurn");
  });

  it("对手被 +2/+4 指到不响警示；我被指到响（22 只看轮到我回应）", () => {
    expect(
      viewPairSounds(
        matchView({ currentPlayerId: OPPONENT }),
        matchView({
          currentPlayerId: OPPONENT,
          phase: "awaiting_draw_response",
          pendingDraw: { count: 2, canChallenge: false },
        }),
      ),
    ).toEqual([]);
    const result = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({
        currentPlayerId: ME,
        phase: "awaiting_draw_response",
        pendingDraw: { count: 2, canChallenge: false },
      }),
    );
    expect(result.map((sound) => sound.id)).toEqual(["promptDrawTargeted"]);
  });

  it("窗口是他的：响的应是抓 UNO（我的机会）而不是报 UNO（他的机会）", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({
        currentPlayerId: OPPONENT,
        phase: "response_window",
        responseWindow: {
          playerId: OPPONENT,
          unoCalled: false,
          jumpIn: false,
          unoPending: true,
        },
      }),
    );
    expect(result.map((sound) => sound.id)).toEqual(["promptCatchUno"]);
  });

  it("窗口是我的：响报 UNO，不响抓 UNO（抓按钮对我不可用）", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({
        currentPlayerId: ME,
        phase: "response_window",
        responseWindow: {
          playerId: ME,
          unoCalled: false,
          jumpIn: false,
          unoPending: true,
        },
      }),
    );
    expect(result.map((sound) => sound.id)).toEqual(["promptCallUno"]);
  });

  it("可跳窗口里我跳不了不响跳牌；我跳得了响（提示只剩「窗口结束」不算机会）", () => {
    expect(
      viewPairSounds(
        matchView({ currentPlayerId: OPPONENT }),
        matchView({
          currentPlayerId: OPPONENT,
          phase: "response_window",
          responseWindow: {
            playerId: OPPONENT,
            unoCalled: false,
            jumpIn: true,
            unoPending: false,
          },
          legalActions: [],
        }),
      ),
    ).toEqual([]);
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({
        currentPlayerId: OPPONENT,
        phase: "response_window",
        responseWindow: {
          playerId: OPPONENT,
          unoCalled: false,
          jumpIn: true,
          unoPending: false,
        },
        legalActions: [{ type: "play", cardId: blue7.id }],
      }),
    );
    expect(result.map((sound) => sound.id)).toEqual(["promptJumpIn"]);
  });

  it("我自己开的可跳窗口（等待他人回应，不是我跳）不响跳牌；窗口归对手时响", () => {
    expect(
      viewPairSounds(
        matchView({ currentPlayerId: ME }),
        matchView({
          currentPlayerId: ME,
          phase: "response_window",
          responseWindow: {
            playerId: ME,
            unoCalled: false,
            jumpIn: true,
            unoPending: false,
          },
          legalActions: [],
        }),
      ),
    ).toEqual([]);
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({
        currentPlayerId: OPPONENT,
        phase: "response_window",
        responseWindow: {
          playerId: OPPONENT,
          unoCalled: false,
          jumpIn: true,
          unoPending: false,
        },
        legalActions: [{ type: "play", cardId: blue7.id }],
      }),
    );
    expect(result.map((sound) => sound.id)).toEqual(["promptJumpIn"]);
  });
});

describe("未连接不产生提醒", () => {
  it("同样的视图变化：已连接响，断线与未连上都不响", () => {
    const transition = (linkState: RoomLinkState) =>
      viewPairSounds(
        matchView({ currentPlayerId: OPPONENT }),
        matchView({ currentPlayerId: ME }),
        { linkState },
      );
    expect(transition(CONNECTED)).toHaveLength(1);
    expect(transition("reconnecting")).toEqual([]);
    expect(transition("offline")).toEqual([]);
    expect(transition("resuming")).toEqual([]);
  });
});

describe("对局数据尚未到达与已结束", () => {
  it("currentMatch 是 undefined：不产生提醒；同一输入补上视图（随开局批到达）就响", () => {
    expect(
      promptSounds({
        currentMatch: undefined,
        previousRemainingMs: 11000,
        currentRemainingMs: 10000,
      }),
    ).toEqual([]);
    const result = promptSounds({
      currentMatch: matchView({ currentPlayerId: ME }),
      latestEvents: [started],
      previousRemainingMs: 11000,
      currentRemainingMs: 10000,
    });
    expect(result.length).toBeGreaterThan(0);
  });

  it("对局已结束（result 已出现）轮到我也不响；没结束时同样变化响（21）", () => {
    expect(
      viewPairSounds(
        matchView({ currentPlayerId: OPPONENT }),
        matchView({
          currentPlayerId: ME,
          phase: "finished",
          result: { winnerId: ME, rankings: [{ playerId: ME, handCount: 0 }] },
        }),
      ),
    ).toEqual([]);
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({ currentPlayerId: ME }),
    );
    expect(result).toHaveLength(1);
  });
});

describe("滴答（26）：秒数与轮次的界", () => {
  /** 我的回合、秒数从 previous 走到 current 的输出 */
  function tickSounds(
    previousRemainingMs: number | null,
    currentRemainingMs: number | null,
  ): PendingSound[] {
    return viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({ currentPlayerId: ME }),
      { previousRemainingMs, currentRemainingMs },
    );
  }

  it("11 秒不滴，10 秒起滴（与界面变橙同一界）", () => {
    expect(tickSounds(12000, 11000)).toEqual([]);
    const at10 = tickSounds(11000, 10000);
    expect(at10).toHaveLength(1);
    expect(at10[0].id).toBe("turnTick");
  });

  it("每减 1 秒一条：10→9 再滴一下", () => {
    const at9 = tickSounds(10000, 9000);
    expect(at9).toHaveLength(1);
    expect(at9[0].id).toBe("turnTick");
  });

  it("同一秒内重复调用不重复：再算一次不再出滴答", () => {
    expect(tickSounds(11000, 10000)).toHaveLength(1);
    expect(tickSounds(10000, 10000)).toEqual([]);
  });

  it("轮到对手不滴；同一时刻轮到我滴", () => {
    const opponents = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({ currentPlayerId: OPPONENT }),
      { previousRemainingMs: 11000, currentRemainingMs: 10000 },
    );
    expect(opponents).toEqual([]);
    const mine = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({ currentPlayerId: ME }),
      { previousRemainingMs: 11000, currentRemainingMs: 10000 },
    );
    expect(mine.map((sound) => sound.id)).toEqual(["turnTick"]);
  });

  it("不计时（null）与尚无上一次值都不滴；有前后两秒才滴", () => {
    expect(tickSounds(11000, null)).toEqual([]);
    expect(tickSounds(null, 10000)).toEqual([]);
    expect(tickSounds(11000, 10000)).toHaveLength(1);
  });

  it("等待出摸到的牌的形态也滴（轮到我做有时限的决定）", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({
        currentPlayerId: ME,
        phase: "awaiting_play_drawn",
        drawnCard: blue7,
      }),
      { previousRemainingMs: 11000, currentRemainingMs: 10000 },
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("turnTick");
  });

  it("秒数回升（新一轮截止时间下发）不滴；正常递减滴", () => {
    expect(tickSounds(5000, 20000)).toEqual([]);
    expect(tickSounds(11000, 10000)).toHaveLength(1);
  });

  it("已到点（秒数到 0）不再滴；还有 1 秒时滴最后一下", () => {
    expect(tickSounds(1000, 0)).toEqual([]);
    expect(tickSounds(2000, 1000)).toHaveLength(1);
  });
});

describe("最后 3 秒变尖", () => {
  /** 第 n 秒的那一声滴答（我的回合、上一秒是 n+1） */
  function tickAtSecond(second: number): PendingSound {
    const result = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({ currentPlayerId: ME }),
      {
        previousRemainingMs: (second + 1) * 1000,
        currentRemainingMs: second * 1000,
      },
    );
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("turnTick");
    return result[0];
  }

  it("第 4 秒与第 10 秒一样（未变尖），第 3 秒起音高变高（尖）", () => {
    const plain = tickAtSecond(10).pitchSemitones;
    expect(tickAtSecond(4).pitchSemitones).toBe(plain);
    expect(tickAtSecond(3).pitchSemitones).toBeGreaterThan(plain);
    expect(tickAtSecond(2).pitchSemitones).toBeGreaterThan(plain);
    expect(tickAtSecond(1).pitchSemitones).toBeGreaterThan(plain);
  });
});

describe("排序与延迟：提醒排在同一批事件音之后", () => {
  it("开局批 + 首手轮到我：发牌声 1200 毫秒之后才响 promptMyTurn", () => {
    const result = promptSounds({
      processedEvents: [],
      latestEvents: [started],
      previousMatch: undefined,
      currentMatch: matchView({ currentPlayerId: ME }),
    });
    expect(result.map((sound) => sound.id)).toEqual([
      "cardDeal",
      "promptMyTurn",
    ]);
    expect(result.map((sound) => sound.delayMs)).toEqual([0, 1200]);
  });

  it("多条同时成立按 21 → 26 排，相邻间隔 120 毫秒", () => {
    const result = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({ currentPlayerId: ME }),
      { previousRemainingMs: 11000, currentRemainingMs: 10000 },
    );
    expect(result.map((sound) => sound.id)).toEqual([
      "promptMyTurn",
      "turnTick",
    ]);
    expect(result.map((sound) => sound.delayMs)).toEqual([0, 120]);
  });

  it("事件音与多条提醒同一批：提醒从事件音最晚结束时刻起、依次 +120", () => {
    const result = promptSounds({
      processedEvents: [],
      latestEvents: [started],
      previousMatch: undefined,
      currentMatch: matchView({ currentPlayerId: ME }),
      previousRemainingMs: 11000,
      currentRemainingMs: 10000,
    });
    expect(result.map((sound) => [sound.id, sound.delayMs])).toEqual([
      ["cardDeal", 0],
      ["promptMyTurn", 1200],
      ["turnTick", 1320],
    ]);
  });
});

describe("提醒只对我响、都带压低标记", () => {
  it("21–26 六条：fromMe 恒真、声像居中、duckMusic 全真", () => {
    const callUno = viewPairSounds(
      matchView({ currentPlayerId: ME }),
      matchView({
        currentPlayerId: ME,
        phase: "response_window",
        responseWindow: {
          playerId: ME,
          unoCalled: false,
          jumpIn: false,
          unoPending: true,
        },
      }),
    );
    const catchUno = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({
        currentPlayerId: OPPONENT,
        phase: "response_window",
        responseWindow: {
          playerId: OPPONENT,
          unoCalled: false,
          jumpIn: false,
          unoPending: true,
        },
      }),
    );
    const jumpIn = viewPairSounds(
      matchView({ currentPlayerId: OPPONENT }),
      matchView({
        currentPlayerId: OPPONENT,
        phase: "response_window",
        responseWindow: {
          playerId: OPPONENT,
          unoCalled: false,
          jumpIn: true,
          unoPending: false,
        },
        legalActions: [{ type: "play", cardId: blue7.id }],
      }),
    );
    const all = [
      ...viewPairSounds(
        matchView({ currentPlayerId: OPPONENT }),
        matchView({ currentPlayerId: ME }),
      ),
      ...viewPairSounds(
        matchView({ currentPlayerId: ME }),
        matchView({
          currentPlayerId: ME,
          phase: "awaiting_draw_response",
          pendingDraw: { count: 2, canChallenge: false },
        }),
      ),
      ...callUno,
      ...catchUno,
      ...jumpIn,
      ...viewPairSounds(
        matchView({ currentPlayerId: ME }),
        matchView({ currentPlayerId: ME }),
        { previousRemainingMs: 11000, currentRemainingMs: 10000 },
      ),
    ];
    expect(all.map((sound) => sound.id)).toEqual([
      "promptMyTurn",
      "promptDrawTargeted",
      "promptCallUno",
      "promptCatchUno",
      "promptJumpIn",
      "turnTick",
    ]);
    for (const sound of all) {
      expect(sound.fromMe).toBe(true);
      expect(sound.pan).toBe(0);
      expect(sound.duckMusic).toBe(true);
    }
  });
});
