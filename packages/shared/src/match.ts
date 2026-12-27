// 对局：由「随机种子、房规、座位列表」创建的确定性纯函数规则引擎。
// 本文件实现创建对局、查询视图与开局事件、查询合法动作、提交动作，
// 以及响应窗口的到期结算。所有随机数都从 Match 里保存的发生器状态取，
// 取完连同新状态一起返回，不引用任何模块级可变量。

import { COLORS, createDeck, type Card, type Color } from "./cards.js";
import { sortHand } from "./hand.js";
import type { HouseRules } from "./protocol.js";
import { nextRandomInt, type RngState } from "./random.js";

/** 对局的阶段，与规格阶段表一一对应（顺序即表中顺序） */
export type MatchPhase =
  | "awaiting_play" // 等待出牌
  | "awaiting_choice" // 等待选择（万能牌/+4 选颜色、7 选换牌对象）
  | "response_window" // 响应窗口（报 UNO、抓 UNO、跳牌）
  | "awaiting_draw_response" // 等待摸牌回应（质疑、叠加、接受摸牌）
  | "awaiting_play_drawn" // 等待出摸到的牌
  | "finished"; // 已结束

/** 出牌方向：回合在座位之间传递的方向；forward 沿座位排列，backward 逆座位排列 */
export type PlayDirection = "forward" | "backward";

/** 玩家提交的动作 */
export type MatchAction =
  | { type: "play"; cardId: string } // 出一张手牌
  | { type: "draw" } // 摸一张
  | { type: "play_drawn"; cardId: string } // 出刚摸到的那张
  | { type: "keep_drawn" } // 放弃出刚摸到的牌
  | { type: "choose_color"; color: Color } // 万能牌落地后选当前颜色
  | { type: "choose_swap_target"; targetPlayerId: string } // 7/0 换牌：打出 7 后选要交换手牌的对象（房规）
  | { type: "challenge" } // 质疑：被 +4 指到的玩家怀疑出牌者手里仍有同色牌
  | { type: "stack"; cardId: string } // 叠加：出自己的 +2/+4 把累计张数转给下一位（房规）
  | { type: "accept_draw" } // 接受被迫摸的牌
  | { type: "call_uno" } // 报 UNO：响应窗口内打出者宣告只剩一张
  | { type: "catch_uno"; targetPlayerId: string }; // 抓 UNO：响应窗口内其他玩家指出没报 UNO 的打出者

/** 动作被拒的原因 */
export type IllegalActionReason =
  | "not_your_turn" // 还没轮到这名玩家
  | "wrong_phase" // 对局不处于这个动作对应的阶段
  | "illegal_card" // 这张牌现在不能出（不是数字牌，或颜色数字都不匹配）
  | "unknown_card"; // 这张牌不在该玩家的手牌里

/** 结算名次里的一项：玩家的剩余手牌数；不包含手牌内容 */
export interface MatchRanking {
  playerId: string;
  handCount: number;
}

/** 对局的结算数据：获胜者和按剩余张数升序的名次，与 finished 事件的内容一致 */
export interface MatchOutcome {
  winnerId: string;
  rankings: MatchRanking[];
}

/** 对局里发生的事：界面只靠事件和自己的视图就能展示对局经过 */
export type MatchEvent =
  | { type: "match_started"; openingCard: Card; direction: PlayDirection } // 对局创建：翻出的首张和抽到的出牌方向
  | {
      type: "played"; // 一张牌落地
      playerId: string;
      card: Card;
      /** 叠加房规：这张牌是叠加动作（stack）打出的；普通打出没有这个字段 */
      stacked?: boolean;
      /**
       * 叠加房规：叠加落地后的累计要摸张数（+2 是之前累计加 2，+4 是之前累计
       * 加 4，+4 选色前的文案与选色后的累计一致）；普通打出没有这个字段
       */
      drawCount?: number;
    }
  | { type: "drew"; playerId: string; count: number } // 摸到了 count 张牌（不含牌的内容）
  | { type: "no_draw"; playerId: string } // 摸牌堆和弃牌堆都空，没有摸到牌，回合结束
  | { type: "skipped"; playerId: string } // 一名玩家被跳过，失去了回合
  | { type: "direction_reversed"; direction: PlayDirection } // 出牌方向调换后的新方向
  | { type: "color_chosen"; playerId: string; color: Color } // 万能牌/+4 落地前，打出者选定了当前颜色
  | {
      type: "hands_swapped"; // 7/0 换牌：打出 7 的玩家和选定对象交换了整手牌（不含手牌内容）
      playerId: string; // 打出 7 的玩家
      targetPlayerId: string; // 和他换牌的对象
    }
  | {
      type: "hands_rotated"; // 7/0 换牌：打出 0 后所有手牌沿出牌方向轮换（不含手牌内容）
      direction: PlayDirection; // 轮换时的出牌方向
    }
  | {
      type: "challenged"; // 一名玩家对 +4 的出牌者发起质疑，事件带双方和成败
      challengerId: string;
      accusedId: string;
      success: boolean;
    }
  | {
      type: "wild_draw_four_returned"; // 质疑成功：出牌者收回那张 +4，当前颜色恢复为 color
      playerId: string;
      color: Color;
    }
  | { type: "uno_called"; playerId: string } // 打出者在响应窗口内报了 UNO
  | {
      type: "uno_caught"; // 没报 UNO 的打出者被抓：playerId 是被罚的人
      playerId: string;
      byPlayerId: string;
    }
  | {
      type: "uno_catch_failed"; // 抓错了：打出者已经报过 UNO，没有惩罚
      byPlayerId: string;
      targetPlayerId: string;
    }
  | { type: "finished"; winnerId: string; rankings: MatchRanking[] }; // 对局结束：获胜者和按剩余张数升序的名次

/** 提交动作的结果：非法动作返回原因，不抛异常 */
export type MatchResult =
  | { ok: true; match: Match; events: MatchEvent[] }
  | { ok: false; reason: IllegalActionReason };

/** 视图里的一个座位：只给出张数，不含手牌内容 */
export interface MatchSeat {
  playerId: string;
  isAi: boolean;
  handCount: number;
}

/** 被迫摸牌的信息：处于「等待摸牌回应」阶段时所有玩家都能看到要摸的张数 */
export interface PendingDraw {
  count: number;
  /** 收视图的玩家本人能否质疑（被 +4 指到的玩家本人是 true，其它人看到 false） */
  canChallenge: boolean;
}

/** 响应窗口的信息：处于「响应窗口」阶段时所有玩家都能看到打出者和报 UNO 与否 */
export interface ResponseWindow {
  /** 打出了倒数第二张牌、正在等待响应的玩家 */
  playerId: string;
  /** 打出者是否已经在窗口内报了 UNO */
  unoCalled: boolean;
  /** 这个窗口能不能用来跳牌（跳牌房规开启，且窗口对应的牌是数字牌或功能牌） */
  jumpIn: boolean;
  /** 这是不是一个有 UNO 要报的响应窗口：打出者打出的是倒数第二张（且不是换牌那次出牌），能报能抓 */
  unoPending: boolean;
}

/** 等待选择的信息：处于「等待选择」阶段时存在，所有玩家都能看到轮到谁（currentPlayerId）和他在选什么 */
export type PendingChoice = { kind: "color" } | { kind: "swap_target" };

/** 按玩家过滤的只读视图：自己的手牌完整可见，别人的只有张数，摸牌堆只有张数 */
export interface MatchView {
  phase: MatchPhase;
  /** 轮到谁出牌 */
  currentPlayerId: string;
  direction: PlayDirection;
  /** 当前颜色；等待选择（万能牌/+4 已打出但还没选颜色）时是 null */
  currentColor: Color | null;
  /** 弃牌堆顶的牌 */
  discardTop: Card;
  /** 摸牌堆剩下的张数 */
  drawPileCount: number;
  /** 收视图的玩家自己的手牌，已按 sortHand 的规则排序 */
  hand: Card[];
  /** 全部座位，按座位顺序排列 */
  players: MatchSeat[];
  /** 该玩家此刻可以提交的动作；不轮到他时是空数组 */
  legalActions: MatchAction[];
  /** 处在「等待出摸到的牌」阶段且轮到他时，是他刚摸到的那张牌；其它情况下这个字段不存在 */
  drawnCard?: Card;
  /** 处在「等待摸牌回应」阶段时存在：轮到的玩家要摸的张数，所有玩家都看得到 */
  pendingDraw?: PendingDraw;
  /** 处在「响应窗口」阶段时存在：打出者和报 UNO 与否，所有玩家都看得到 */
  responseWindow?: ResponseWindow;
  /** 处在「等待选择」阶段时存在：轮到的玩家在选颜色还是选换牌对象，所有玩家都看得到 */
  pendingChoice?: PendingChoice;
  /** 对局的结算数据；阶段为「已结束」时存在，内容和 finished 事件一致 */
  result?: MatchOutcome;
}

/**
 * 等待选择阶段里待结算的内容。kind 是 "color" 时是万能牌或 +4：打出者已经把它
 * 打上弃牌堆顶，选定颜色后才结算效果。advanceAfterChoice 表示选完后是否把回合
 * 交给下一位——打出的牌要交（+4 交给的是被迫摸牌的下家），开局翻出的首张不交
 * （起始玩家接着出牌）。previousColor 是打出这张牌之前的当前颜色（质疑成功后
 * 恢复用；开局翻出的首张之前没有颜色，是 null）。challengeable 只对 +4 有意义：
 * 打出那一刻打出者手里是否有打出前当前颜色的牌（质疑成败的判定依据），
 * 不出现在任何视图里。stackDrawCount 是叠加房规下的累计张数（不含这张 +4
 * 自己的 4 张）：叠加一张 +4 时选完颜色后累计 stackDrawCount + 4；普通打出的
 * 万能牌/+4 是 0。kind 是 "swap_target" 时是 7/0 换牌房规打出的一张 7：
 * 打出者选定交换手牌的对象后再落地（见 chooseSwapTarget）。
 * 两种情况都不出现在任何视图里，视图只有 kind（见 PendingChoice）。
 */
type PendingChoiceState =
  | {
      kind: "color";
      card: Card;
      actorIndex: number;
      advanceAfterChoice: boolean;
      previousColor: Color | null;
      challengeable: boolean;
      stackDrawCount: number;
    }
  | { kind: "swap_target"; card: Card; actorIndex: number };

/**
 * 等待摸牌回应阶段里待结算的 +4：由哪位玩家打出、打出之前的当前颜色、
 * 打出那一刻他手里是否有打出前当前颜色的牌（质疑成败的判定依据）。
 * 这个事实只存在对局状态里，不出现在任何玩家的视图里；其它阶段是 null。
 */
interface PendingDrawFour {
  actorIndex: number;
  previousColor: Color;
  challengeable: boolean;
}

/**
 * 响应窗口阶段里待结算的牌：打出者打出的是倒数第二张，牌已上弃牌堆顶、
 * 颜色已定，效果等窗口关闭后才结算。card 就是那张牌；drawFour 只对 +4 有意义
 * （打出之前的当前颜色和质疑判定，与 PendingDrawFour 的内容一致）；
 * stackDrawCount 是叠加房规下已经累计的张数（叠加动作出牌时非 0）。
 * suppressUno 是 7/0 换牌的标记：这张牌的落地里带了换牌（打出 7 后交换、
 * 打出 0 后轮换），这次出牌不打开有 UNO 要报的响应窗口——窗口里没有报 UNO 和抓 UNO，
 * 只有跳牌（打出者也不需要报）。普通开窗是 false。
 */
interface PendingWindow {
  card: Card;
  actorIndex: number;
  unoCalled: boolean;
  /**
   * 这是不是一个有 UNO 要报的响应窗口：打出者打出之后手牌正好 1 张，且不是换牌那次出牌。
   * 窗口内抓 UNO 成功后置 false（UNO 已决：不能再抓、打出者不能补报），
   * 窗口本身按跳牌窗口继续留到到期。
   */
  unoPending: boolean;
  drawFour: { previousColor: Color; challengeable: boolean } | null;
  stackDrawCount: number;
  suppressUno: boolean;
}

/** 对局的内部状态；只通过本模块的公共函数访问 */
interface MatchState {
  phase: MatchPhase;
  houseRules: HouseRules;
  /** 发生器状态：洗牌、重洗、摸牌堆重洗等所有随机性的来源 */
  rng: RngState;
  players: ReadonlyArray<{ playerId: string; isAi: boolean }>;
  /** 与 players 同序的手牌 */
  hands: Card[][];
  /** 摸牌堆，数组末尾是堆顶 */
  drawPile: Card[];
  /** 弃牌堆，数组末尾是堆顶 */
  discardPile: Card[];
  currentPlayerIndex: number;
  direction: PlayDirection;
  /** 当前颜色；等待选择阶段（颜色未定）是 null */
  currentColor: Color | null;
  /** 等待出摸到的牌阶段里刚摸到的那张牌；其它阶段是 null */
  drawnCard: Card | null;
  /** 等待选择阶段里待结算的内容（万能牌/+4 选色、7/0 换牌的选对象）；其它阶段是 null */
  pendingChoice: PendingChoiceState | null;
  /** 等待摸牌回应阶段里轮到的玩家要摸的张数；其它阶段是 0 */
  pendingDrawCount: number;
  /** 等待摸牌回应阶段里待质疑的 +4 及其判定依据；摸牌不是 +4 造成时是 null */
  pendingDrawFour: PendingDrawFour | null;
  /** 响应窗口阶段里待结算的牌；其它阶段是 null */
  responseWindow: PendingWindow | null;
  /** 创建对局时发生的事件（match_started 在前，其后是首张效果），顺序固定 */
  openingEvents: MatchEvent[];
  /** 对局结束时的结算数据；其它阶段是 null */
  result: MatchOutcome | null;
}

/** 对局状态的不透明类型：调用方只通过公共函数访问，字段随时可能调整 */
const stateKey = Symbol("uno.match");
export interface Match {
  readonly [stateKey]: MatchState;
}

/** 座位数下限：至少两名玩家才能开始对局 */
const MIN_PLAYERS = 2;
/** 座位数上限：一副 108 张的牌最多发 8 人（房间座位上限同用这一个值） */
export const MAX_PLAYERS = 8;
/** 每名玩家的起手张数 */
const HAND_SIZE = 7;

/** 取走堆顶的牌；空堆是不可达状态，防御性抛错 */
function takeTop(pile: Card[]): Card {
  const card = pile.pop();
  if (card === undefined) {
    throw new Error("摸牌堆或弃牌堆为空");
  }
  return card;
}

/** Fisher-Yates 洗牌：返回洗好的新数组和新发生器状态 */
function shuffle(
  cards: ReadonlyArray<Card>,
  rng: RngState,
): { cards: Card[]; rng: RngState } {
  const result = [...cards];
  let state = rng;
  for (let target = result.length - 1; target >= 1; target -= 1) {
    const drawn = nextRandomInt(state, target + 1);
    state = drawn.state;
    const swap = drawn.value;
    [result[target], result[swap]] = [result[swap], result[target]];
  }
  return { cards: result, rng: state };
}

/**
 * 创建对局：洗整副 108 张、每人发 7 张、定起始玩家和出牌方向、翻首张。
 * 顺序固定：洗整副 → 逐张轮流发牌 → 抽起始玩家 → 抽出牌方向 → 翻首张。
 * 首张是 +4 时放回摸牌堆、重洗、再翻；首张是万能牌时不重洗，对局直接进入
 * 「等待选择」，由起始玩家选颜色（选完仍由起始玩家先出牌，见 chooseColor）。
 * 首张是功能牌时效果立即作用在起始玩家身上（跳过：失去回合；反转：调换方向，
 * 三人以上先出的是起始玩家沿新方向的下一位、两人对局起始玩家失去回合由对方先出；
 * +2：起始玩家摸两张并失去回合，回合交给他的下一位），事件可用 getOpeningEvents
 * 查询。
 * 座位数不在 2 到 8 之间、id 为空或重复时抛错。
 */
export function createMatch(options: {
  seed: number;
  houseRules: HouseRules;
  players: ReadonlyArray<{ playerId: string; isAi: boolean }>;
}): Match {
  const players = options.players.map((player) => ({
    playerId: player.playerId,
    isAi: player.isAi,
  }));
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new Error(
      `玩家数量必须在 ${MIN_PLAYERS} 到 ${MAX_PLAYERS} 之间：${players.length}`,
    );
  }
  for (const player of players) {
    if (player.playerId.length === 0) {
      throw new Error("玩家 id 不能为空字符串");
    }
  }
  const distinctIds = new Set(players.map((player) => player.playerId));
  if (distinctIds.size !== players.length) {
    throw new Error("玩家 id 不能重复");
  }

  // 种子按 uint32 归一化后作为发生器的初始状态
  let rng: RngState = options.seed >>> 0;
  const shuffled = shuffle(createDeck(), rng);
  rng = shuffled.rng;
  let drawPile = shuffled.cards;

  // 逐张轮流发牌：第 1 轮每人一张，共 7 轮，从座位 0 开始
  const hands: Card[][] = players.map(() => []);
  for (let dealRound = 0; dealRound < HAND_SIZE; dealRound += 1) {
    for (const hand of hands) {
      hand.push(takeTop(drawPile));
    }
  }

  // 起始玩家和出牌方向各抽一次随机数
  const startDraw = nextRandomInt(rng, players.length);
  rng = startDraw.state;
  const directionDraw = nextRandomInt(rng, 2);
  rng = directionDraw.state;
  const direction: PlayDirection =
    directionDraw.value === 0 ? "forward" : "backward";

  // 翻首张：+4 放回摸牌堆重洗再翻；万能牌不重洗，等起始玩家选颜色（见下）
  // 首张 +2 让起始玩家摸牌时可能重洗弃牌堆，所以这里用 let
  let discardPile: Card[] = [];
  let currentColor: Color | null;
  let openingCard: Card;
  let openingChoice: PendingChoiceState | null = null;
  for (;;) {
    const card = takeTop(drawPile);
    if (card.kind === "wild_draw_four") {
      drawPile.push(card);
      const reshuffled = shuffle(drawPile, rng);
      rng = reshuffled.rng;
      drawPile = reshuffled.cards;
      continue;
    }
    discardPile.push(card);
    openingCard = card;
    break;
  }
  if (openingCard.kind === "wild") {
    // 首张是万能牌：直接进入等待选择，起始玩家选完颜色后仍由他先出牌。
    // 首张是 7 或 0（7/0 换牌房规开启）时当作普通数字牌，不触发换牌：
    // 开局没有出牌者，换牌没有对象，下面不走 landCard。
    currentColor = null;
    openingChoice = {
      kind: "color",
      card: { ...openingCard },
      actorIndex: startDraw.value,
      advanceAfterChoice: false,
      // 首张之前没有当前颜色，也不存在质疑
      previousColor: null,
      challengeable: false,
      stackDrawCount: 0,
    };
  } else {
    currentColor = openingCard.color;
  }

  // 开局事件：match_started 在前（带抽到的出牌方向），其后是首张效果产生的事件
  const openingEvents: MatchEvent[] = [
    { type: "match_started", openingCard: { ...openingCard }, direction },
  ];
  let currentPlayerIndex = startDraw.value;
  let playDirection = direction;
  if (openingCard.kind === "skip") {
    // 首张是跳过：失去回合的是起始玩家（规格：首张效果作用于起始玩家），
    // 先出牌的是他在出牌方向上的下一位
    currentPlayerIndex = stepFrom(direction, players.length, startDraw.value);
    openingEvents.push({
      type: "skipped",
      playerId: players[startDraw.value]?.playerId ?? "",
    });
  } else if (openingCard.kind === "reverse" && players.length === 2) {
    // 首张是反转（两人对局）：反转等同跳过且效果作用于起始玩家——起始玩家
    // 失去回合，对方先出，方向反过来
    const reversed: PlayDirection =
      direction === "forward" ? "backward" : "forward";
    currentPlayerIndex = stepFrom(reversed, players.length, startDraw.value);
    playDirection = reversed;
    openingEvents.push(
      { type: "direction_reversed", direction: reversed },
      {
        type: "skipped",
        playerId: players[startDraw.value]?.playerId ?? "",
      },
    );
  } else if (openingCard.kind === "reverse") {
    // 首张是反转（三人以上）：调换出牌方向，没有人失去回合，先出的是起始玩家
    // 沿新方向的下一位（官方规则：起始玩家充当发牌者）
    const resolved = resolveActionCard(
      openingCard,
      players,
      direction,
      startDraw.value,
      hands,
      drawPile,
      [...discardPile],
      rng,
    );
    rng = resolved.rng;
    drawPile = resolved.drawPile;
    currentPlayerIndex = resolved.currentPlayerIndex;
    playDirection = resolved.direction;
    openingEvents.push(...resolved.events);
  } else if (openingCard.kind === "draw_two") {
    // 首张是 +2：作用于起始玩家（规格：首张效果作用于起始玩家）——起始玩家
    // 摸两张并失去回合，回合沿出牌方向交给他的下一位
    const outcome = drawCards(
      2,
      hands,
      startDraw.value,
      drawPile,
      discardPile,
      rng,
    );
    rng = outcome.rng;
    drawPile = outcome.drawPile;
    discardPile = outcome.discardPile;
    currentPlayerIndex = stepFrom(direction, players.length, startDraw.value);
    openingEvents.push(
      drawOutcomeEvent(
        players[startDraw.value]?.playerId ?? "",
        outcome.drawn,
      ),
    );
  }

  const state: MatchState = {
    phase: openingChoice === null ? "awaiting_play" : "awaiting_choice",
    houseRules: { ...options.houseRules },
    rng,
    players,
    hands,
    drawPile,
    discardPile,
    currentPlayerIndex,
    direction: playDirection,
    currentColor,
    drawnCard: null,
    pendingChoice: openingChoice,
    pendingDrawCount: 0,
    pendingDrawFour: null,
    responseWindow: null,
    openingEvents,
    result: null,
  };
  return { [stateKey]: state };
}

/** 取座位下标；playerId 不在座位列表里时抛错（与 getView 同样的做法） */
function seatIndexOf(state: MatchState, playerId: string): number {
  const index = state.players.findIndex(
    (player) => player.playerId === playerId,
  );
  if (index < 0) {
    throw new Error(`玩家不在对局的座位列表里：${playerId}`);
  }
  return index;
}

/** 堆顶的牌；空堆是不可达状态，防御性抛错 */
function topOf(pile: ReadonlyArray<Card>): Card {
  const card = pile[pile.length - 1];
  if (card === undefined) {
    throw new Error("弃牌堆为空");
  }
  return card;
}

/**
 * 按玩家过滤的只读视图：hand 和 players 都是新建的数组，牌也是副本，
 * 调用方改视图不会影响对局状态；playerId 不在座位列表里时抛错。
 * drawnCard 只在「等待出摸到的牌」阶段且轮到收视图的玩家本人时存在；
 * result 只在「已结束」阶段存在。
 */
export function getView(match: Match, playerId: string): MatchView {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  const currentPlayer = state.players[state.currentPlayerIndex];
  const discardTop = topOf(state.discardPile);
  if (currentPlayer === undefined) {
    throw new Error("对局状态不完整");
  }
  const view: MatchView = {
    phase: state.phase,
    currentPlayerId: currentPlayer.playerId,
    direction: state.direction,
    currentColor: state.currentColor,
    discardTop: { ...discardTop },
    drawPileCount: state.drawPile.length,
    hand: sortHand(state.hands[index] ?? []).map((card) => ({ ...card })),
    players: state.players.map((player, seat) => ({
      playerId: player.playerId,
      isAi: player.isAi,
      handCount: (state.hands[seat] ?? []).length,
    })),
    legalActions: getLegalActions(match, playerId),
  };
  if (
    state.phase === "awaiting_play_drawn" &&
    index === state.currentPlayerIndex &&
    state.drawnCard !== null
  ) {
    view.drawnCard = { ...state.drawnCard };
  }
  if (state.phase === "awaiting_draw_response") {
    // 所有玩家都能看到被指到的玩家要摸几张；只有本人能质疑（这次摸牌由 +4 造成时）
    view.pendingDraw = {
      count: state.pendingDrawCount,
      canChallenge:
        index === state.currentPlayerIndex && state.pendingDrawFour !== null,
    };
  }
  if (state.phase === "response_window" && state.responseWindow !== null) {
    // 所有玩家都能看到打出者、报 UNO 与否、能不能跳牌和是不是有 UNO 要报的窗口；不含任何牌的内容
    view.responseWindow = {
      playerId: state.players[state.responseWindow.actorIndex]?.playerId ?? "",
      unoCalled: state.responseWindow.unoCalled,
      jumpIn: windowOpenToJumpIn(state, state.responseWindow),
      unoPending: state.responseWindow.unoPending,
    };
  }
  if (state.phase === "awaiting_choice" && state.pendingChoice !== null) {
    // 所有玩家都能看到轮到谁（currentPlayerId）和他在选什么；不含任何牌的内容
    view.pendingChoice = { kind: state.pendingChoice.kind };
  }
  if (state.phase === "finished" && state.result !== null) {
    view.result = {
      winnerId: state.result.winnerId,
      rankings: state.result.rankings.map((ranking) => ({ ...ranking })),
    };
  }
  return view;
}

/** 复制事件（深拷贝其中的牌和名次），调用方改动返回值不影响对局状态 */
function copyEvent(event: MatchEvent): MatchEvent {
  if (event.type === "played") {
    return { ...event, card: { ...event.card } };
  }
  if (event.type === "match_started") {
    return { ...event, openingCard: { ...event.openingCard } };
  }
  if (event.type === "finished") {
    return {
      ...event,
      rankings: event.rankings.map((ranking) => ({ ...ranking })),
    };
  }
  return { ...event };
}

/**
 * 创建对局时发生的事件：match_started 在前（翻出的首张和抽到的出牌方向），
 * 其后是首张功能牌作用在起始玩家身上产生的事件（如有）。顺序固定，
 * 界面靠它显示「首张是什么、谁先行动、首张造成了什么效果」。
 * 返回的是副本，改动返回值不影响对局状态。
 */
export function getOpeningEvents(match: Match): MatchEvent[] {
  return match[stateKey].openingEvents.map(copyEvent);
}

/**
 * 这张牌现在能不能出：与当前颜色同色，或与弃牌堆顶的牌面相同
 * （数字牌对数字、跳过对跳过、反转对反转、+2 对 +2）。
 * 万能牌和 +4 轮到自己时恒可出（「手里有同色牌就不该出 +4」是质疑的事，
 * 与出牌合法性无关）。
 */
function canPlayCard(
  card: Card,
  currentColor: Color | null,
  discardTop: Card,
): boolean {
  if (isWildCard(card)) {
    return true;
  }
  if (card.color === currentColor) {
    return true;
  }
  if (card.kind === "number") {
    return discardTop.kind === "number" && card.value === discardTop.value;
  }
  return discardTop.kind === card.kind;
}

/** 万能牌或 +4：无色牌，落地后先等打出者选颜色（类型谓词：收窄后的牌带 color 字段可判别） */
function isWildCard(
  card: Card,
): card is Card & { kind: "wild" | "wild_draw_four" } {
  return card.kind === "wild" || card.kind === "wild_draw_four";
}

/** 功能牌（跳过、反转、+2）：带颜色，落地即结算效果 */
function isActionCard(
  card: Card,
): card is Card & { kind: "skip" | "reverse" | "draw_two" } {
  return (
    card.kind === "skip" ||
    card.kind === "reverse" ||
    card.kind === "draw_two"
  );
}

/** 数字牌或功能牌（跳牌房规只为这两种牌开窗口，万能牌和 +4 落地后不开） */
function isNumberOrActionCard(card: Card): boolean {
  return card.kind === "number" || isActionCard(card);
}

/** 跳牌房规开启且窗口对应的牌是数字牌/功能牌：窗口里能跳牌（其余只有报/抓 UNO 和到期） */
function windowOpenToJumpIn(state: MatchState, window: PendingWindow): boolean {
  return state.houseRules.jumpIn && isNumberOrActionCard(window.card);
}

/**
 * 这张牌能不能用来跳弃牌堆顶：与顶牌完全相同——数字牌同色同数字，
 * 功能牌同色同种类；万能牌和 +4 不能用来跳。
 */
function matchesTopForJump(card: Card, top: Card): boolean {
  if (isWildCard(card)) {
    return false;
  }
  if (card.kind === "number") {
    return (
      top.kind === "number" &&
      card.value === top.value &&
      card.color === top.color
    );
  }
  return top.kind === card.kind && card.color === top.color;
}

/**
 * 自动选颜色：选该玩家手里数量最多的颜色；平局时按红、黄、绿、蓝的固定顺序
 * 取先者；手里没有带颜色的牌（只有万能牌/+4 或没有手牌）时取红色。
 * 结果只取决于对局状态（该玩家的手牌），是「超时自动选色」和 AI 选色的依据；
 * playerId 不在座位列表里时抛错（与 getView 同样的做法）。
 */
export function pickAutoColor(match: Match, playerId: string): Color {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  const counts = new Map<Color, number>(COLORS.map((color) => [color, 0]));
  for (const card of state.hands[index] ?? []) {
    if (!isWildCard(card)) {
      counts.set(card.color, (counts.get(card.color) ?? 0) + 1);
    }
  }
  let best: Color = "red";
  let bestCount = -1;
  for (const color of COLORS) {
    const count = counts.get(color) ?? 0;
    if (count > bestCount) {
      bestCount = count;
      best = color;
    }
  }
  return best;
}

/**
 * 自动选 7/0 换牌的对象（7/0 换牌房规）：选手牌最少的其他玩家；并列时按座位
 * 列表的顺序取先者。结果只取决于对局状态（各玩家的手牌数），是「选对象超时
 * 自动选」和 AI 打出 7 时选对象的依据；只读对局状态，不修改对局。
 * playerId 不在座位列表里时抛错（与 getView 同样的做法）；座位至少两名玩家，
 * 所以总能选出一个其他玩家。
 */
export function pickAutoSwapTarget(match: Match, playerId: string): string {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  let bestIndex = -1;
  let bestCount = Number.POSITIVE_INFINITY;
  for (let seat = 0; seat < state.players.length; seat += 1) {
    if (seat === index) {
      continue;
    }
    const count = (state.hands[seat] ?? []).length;
    if (count < bestCount) {
      bestCount = count;
      bestIndex = seat;
    }
  }
  return state.players[bestIndex]?.playerId ?? "";
}

/**
 * 查询该玩家此刻可以提交的动作。
 * 不轮到他、或对局不处于等待他行动的阶段时，返回空数组。
 * 顺序固定：等待出牌阶段先按手牌排序后的顺序列出能出的牌（万能牌和 +4 在
 * 有颜色的牌之后），最后是摸牌；等待出摸到的牌阶段先出刚摸到的那张，再是放弃。
 */
export function getLegalActions(match: Match, playerId: string): MatchAction[] {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  if (state.phase === "response_window") {
    // 响应窗口：打出者报 UNO（只能一次），其他每个人可以抓打出者；
    // 跳牌房规开启且窗口对应的牌是数字牌/功能牌时，其他每个人还能列出
    // 手里与弃牌堆顶完全相同的牌（跳牌）。窗口的出牌者本人不能跳自己刚打出的牌。
    const window = state.responseWindow;
    if (window === null) {
      throw new Error("对局状态不完整");
    }
    if (index === window.actorIndex) {
      // 没有 UNO 要报（跳牌窗口、换牌那次出牌）或已报过：打出者没有动作
      return !window.unoPending || window.unoCalled
        ? []
        : [{ type: "call_uno" }];
    }
    const actions: MatchAction[] = [];
    if (windowOpenToJumpIn(state, window)) {
      const discardTop = topOf(state.discardPile);
      for (const card of sortHand(state.hands[index] ?? [])) {
        if (matchesTopForJump(card, discardTop)) {
          actions.push({ type: "play", cardId: card.id });
        }
      }
    }
    // 没有 UNO 要报时抓不了 UNO（打出者既不需要报也不会被抓）
    if (window.unoPending) {
      const actorId = state.players[window.actorIndex]?.playerId ?? "";
      actions.push({ type: "catch_uno", targetPlayerId: actorId });
    }
    return actions;
  }
  if (index !== state.currentPlayerIndex) {
    return [];
  }
  if (state.phase === "awaiting_play") {
    const discardTop = topOf(state.discardPile);
    const actions: MatchAction[] = sortHand(state.hands[index] ?? [])
      .filter((card) => canPlayCard(card, state.currentColor, discardTop))
      .map((card) => ({ type: "play", cardId: card.id }));
    actions.push({ type: "draw" });
    return actions;
  }
  if (state.phase === "awaiting_choice") {
    const pending = state.pendingChoice;
    if (pending === null) {
      throw new Error("对局状态不完整");
    }
    if (pending.kind === "swap_target") {
      // 7/0 换牌：打出 7 的玩家从每个其他玩家里选一个换牌对象（按座位顺序列出）
      const ownId = state.players[index]?.playerId ?? "";
      return state.players
        .filter((player) => player.playerId !== ownId)
        .map((player) => ({
          type: "choose_swap_target",
          targetPlayerId: player.playerId,
        }));
    }
    // 万能牌/+4 已经打出：打出者从四种颜色里选一种作为当前颜色（按红黄绿蓝固定顺序列出）
    return COLORS.map((color) => ({ type: "choose_color", color }));
  }
  if (state.phase === "awaiting_draw_response") {
    // 规格超时表的顺序：质疑（仅 +4 造成时）、继续叠加（仅开启叠加）、接受摸牌
    const actions: MatchAction[] = [];
    if (state.pendingDrawFour !== null) {
      actions.push({ type: "challenge" });
    }
    if (state.houseRules.stacking && !stackBlockedByLastPlusFour(state)) {
      // 叠加：顶牌是 +2 时 +2 和 +4 都能接；顶牌是 +4 时只有 +4 能接；
      // 万能牌不能用来叠加（配对见 canStackCard）。出牌合法性不要求颜色相同。
      // 例外：上一张 +4 是出牌者的最后一张时不能叠加（质疑不成功则出牌者获胜）。
      for (const card of sortHand(state.hands[index] ?? [])) {
        if (canStackCard(card, state)) {
          actions.push({ type: "stack", cardId: card.id });
        }
      }
    }
    actions.push({ type: "accept_draw" });
    return actions;
  }
  if (state.phase === "awaiting_play_drawn") {
    const drawn = state.drawnCard;
    if (drawn === null) {
      throw new Error("对局状态不完整");
    }
    return [{ type: "play_drawn", cardId: drawn.id }, { type: "keep_drawn" }];
  }
  return [];
}

/**
 * 上一张 +4 是出牌者的最后一张（他打出后手牌已空）时不能再叠加：
 * 这个等待摸牌回应阶段的合法动作只有质疑和接受摸牌——否则出牌者手牌为 0
 * 却不会获胜（规格：质疑不成功则出牌者获胜）。
 * 从 +4 落地到被指到的玩家行动之间没有别的动作会改出牌者的手牌，
 * 所以「现在手牌为空」与「打出的是最后一张」等价。
 */
function stackBlockedByLastPlusFour(state: MatchState): boolean {
  return (
    state.pendingDrawFour !== null &&
    (state.hands[state.pendingDrawFour.actorIndex] ?? []).length === 0
  );
}

/**
 * 叠加的配对（规格用户故事 54/55/56）：顶牌是 +2（pendingDrawFour 为 null）
 * 时 +2 和 +4 都能接；顶牌是 +4（pendingDrawFour 记着质疑依据）时只有 +4 能接；
 * 万能牌不能接。叠加不要求颜色相同。getLegalActions 和 stackCard 共用这个
 * 判定，保证「列出来的叠加动作」和「提交叠加」不会分叉。
 */
function canStackCard(card: Card, state: MatchState): boolean {
  if (card.kind === "wild_draw_four") {
    return true;
  }
  if (card.kind === "draw_two") {
    return state.pendingDrawFour === null;
  }
  return false;
}

/** 从某个座位出发，沿给定方向的下一位 */
function stepFrom(
  direction: PlayDirection,
  count: number,
  index: number,
): number {
  return direction === "forward"
    ? (index + 1) % count
    : (index - 1 + count) % count;
}

/** 沿出牌方向把回合传给下一位 */
function advanceTurn(state: MatchState): number {
  return stepFrom(
    state.direction,
    state.players.length,
    state.currentPlayerIndex,
  );
}

/**
 * 摸牌堆空时把弃牌堆除顶牌外重洗成新的摸牌堆（顶牌保留在弃牌堆）；
 * 弃牌堆只剩顶牌（无牌可重洗，两堆都空）时返回 null。
 */
function reshuffleDiscardIntoDraw(
  discardPile: Card[],
  rng: RngState,
): { drawPile: Card[]; discardPile: Card[]; rng: RngState } | null {
  if (discardPile.length <= 1) {
    return null;
  }
  const top = topOf(discardPile);
  const reshuffled = shuffle(discardPile.slice(0, -1), rng);
  return {
    drawPile: reshuffled.cards,
    discardPile: [top],
    rng: reshuffled.rng,
  };
}

/** 摸牌的结果事件：摸到几张发 drew，一张没摸到（两堆都空）发 no_draw */
function drawOutcomeEvent(playerId: string, drawn: number): MatchEvent {
  return drawn > 0
    ? { type: "drew", playerId, count: drawn }
    : { type: "no_draw", playerId };
}

/**
 * 给某个座位摸 count 张：摸牌堆空时先把弃牌堆除顶牌外重洗成新的摸牌堆；
 * 两堆都空时剩下的摸不到。传入的手牌、摸牌堆、弃牌堆数组归这里所有，
 * 返回值连同摸到的张数一起给出（摸牌事件由调用方按张数组装）。
 */
function drawCards(
  count: number,
  hands: Card[][],
  handIndex: number,
  drawPile: Card[],
  discardPile: Card[],
  rng: RngState,
): {
  hands: Card[][];
  drawPile: Card[];
  discardPile: Card[];
  rng: RngState;
  drawn: number;
} {
  let state = rng;
  let pile = drawPile;
  let discard = discardPile;
  let drawn = 0;
  for (let i = 0; i < count; i += 1) {
    if (pile.length === 0) {
      // 弃牌堆只剩顶牌时无牌可重洗，两堆都空
      const reshuffled = reshuffleDiscardIntoDraw(discard, state);
      if (reshuffled === null) {
        break;
      }
      state = reshuffled.rng;
      pile = reshuffled.drawPile;
      discard = reshuffled.discardPile;
    }
    const card = pile.pop();
    if (card === undefined) {
      break;
    }
    (hands[handIndex] ?? []).push({ ...card });
    drawn += 1;
  }
  return { hands, drawPile: pile, discardPile: discard, rng: state, drawn };
}

/** 组装一个新对局状态（所有数组都是新的，不与旧状态共享）；阶段专属字段默认清空 */
function nextState(
  state: MatchState,
  changes: Partial<MatchState> & {
    hands: Card[][];
    drawPile: Card[];
    discardPile: Card[];
  },
): Match {
  return {
    [stateKey]: {
      ...state,
      drawnCard: null,
      pendingChoice: null,
      pendingDrawCount: 0,
      pendingDrawFour: null,
      responseWindow: null,
      ...changes,
    },
  };
}

/** 手牌数升序的名次；张数相同时按座位顺序（sort 是稳定排序） */
function rankingsOf(
  state: MatchState,
  hands: ReadonlyArray<Card[]>,
): MatchRanking[] {
  return state.players
    .map((player, seat) => ({
      playerId: player.playerId,
      handCount: (hands[seat] ?? []).length,
    }))
    .sort((left, right) => left.handCount - right.handCount);
}

/**
 * 功能牌（跳过、反转、+2）的结算：给出落地时的局面和行动者，
 * 返回效果事件和结算后的回合、方向、摸牌堆与弃牌堆及发生器状态。
 * 跳过：下一位失去回合，轮到他的下一位。反转：调换出牌方向（两人对局等同跳过）。
 * +2（没有开启叠加时）：下一位摸两张并失去回合；重洗规则与摸牌相同，
 * 两堆都空时摸不到，但他仍然失去回合。
 * 传入的手牌数组会被就地修改（+2 给下家追加摸到的牌）。
 */
function resolveActionCard(
  card: Card,
  players: ReadonlyArray<{ playerId: string }>,
  direction: PlayDirection,
  actorIndex: number,
  hands: Card[][],
  drawPile: Card[],
  discardPile: Card[],
  rng: RngState,
): {
  hands: Card[][];
  drawPile: Card[];
  discardPile: Card[];
  rng: RngState;
  currentPlayerIndex: number;
  direction: PlayDirection;
  events: MatchEvent[];
} {
  const count = players.length;
  const playerIdOf = (index: number): string => players[index]?.playerId ?? "";
  // 两人对局的反转等同跳过（方向不变，下一位失去回合）
  if (card.kind === "skip" || (card.kind === "reverse" && count === 2)) {
    const victim = stepFrom(direction, count, actorIndex);
    return {
      hands,
      drawPile,
      discardPile,
      rng,
      currentPlayerIndex: stepFrom(direction, count, victim),
      direction,
      events: [{ type: "skipped", playerId: playerIdOf(victim) }],
    };
  }
  if (card.kind === "reverse") {
    const newDirection: PlayDirection =
      direction === "forward" ? "backward" : "forward";
    return {
      hands,
      drawPile,
      discardPile,
      rng,
      currentPlayerIndex: stepFrom(newDirection, count, actorIndex),
      direction: newDirection,
      events: [{ type: "direction_reversed", direction: newDirection }],
    };
  }
  // +2：下一位摸两张并失去回合
  const victim = stepFrom(direction, count, actorIndex);
  const outcome = drawCards(2, hands, victim, drawPile, discardPile, rng);
  const drawEvent: MatchEvent = drawOutcomeEvent(
    playerIdOf(victim),
    outcome.drawn,
  );
  return {
    hands: outcome.hands,
    drawPile: outcome.drawPile,
    discardPile: outcome.discardPile,
    rng: outcome.rng,
    currentPlayerIndex: stepFrom(direction, count, victim),
    direction,
    events: [drawEvent],
  };
}

/**
 * 打开响应窗口：牌已上弃牌堆顶、当前颜色已更新，阶段变为「响应窗口」，
 * 出牌者仍轮到（下一位不能行动）。窗口里可以报 UNO、抓 UNO，跳牌房规开启
 * 且窗口对应的牌是数字牌/功能牌时还能跳牌；窗口关闭后才结算这张牌的效果
 * （待结算的内容记录在 window 里）。window.actorIndex 是出牌者的座位下标
 * （跳牌时是跳入者，普通打出时与轮到的座位相同）。events 是这次提交已经
 * 产生的事件（通常带 played；7/0 换牌时还有换牌事件），原样作为结果事件。
 */
function openResponseWindow(
  state: MatchState,
  card: Card,
  hands: Card[][],
  discardPile: Card[],
  events: MatchEvent[],
  window: Omit<PendingWindow, "unoPending">,
): MatchResult {
  // 走到这里的是数字牌和功能牌（万能牌/+4 的窗口在 chooseColor 里打开），
  // 都带颜色；无色牌不会出现在这个分支
  const nextColor = "color" in card ? card.color : state.currentColor;
  // 有 UNO 要报的响应窗口的条件：这次出牌打出之后手牌正好剩 1 张，且不是换牌那次出牌
  const unoPending =
    (hands[window.actorIndex] ?? []).length === 1 && !window.suppressUno;
  return {
    ok: true,
    match: nextState(state, {
      phase: "response_window",
      hands,
      drawPile: [...state.drawPile],
      discardPile,
      // 窗口的出牌者仍轮到（下一位不能行动）；跳牌时轮次转到跳入者
      currentPlayerIndex: window.actorIndex,
      currentColor: nextColor,
      responseWindow: { ...window, unoPending },
    }),
    events,
  };
}

/**
 * 出牌前打出者手里有没有出牌前当前颜色的牌（万能牌和 +4 不算）——+4 被质疑
 * 成败的判定依据（有，质疑成功；没有，质疑失败）。必须在手牌减一之前调用：
 * 把 +4 作为最后一张打出时手里没有别的牌，质疑必然失败。
 */
function hasColorCardBeforePlay(
  hand: Card[],
  currentColor: Color | null,
): boolean {
  if (currentColor === null) {
    return false;
  }
  return hand.some(
    (card) => !isWildCard(card) && card.color === currentColor,
  );
}

/**
 * 一张牌落地（hands 里已经移除了这张牌）：产生 played 事件、换当前颜色；
 * 手牌出完则对局结束（功能牌不结算效果），否则结算效果并轮到下一位。
 * 唯一例外是最后一张为 +4：不直接结束，仍进入等待选择，选完颜色后下一位
 * 进入等待摸牌回应——出牌前手里没有别的牌，质疑必然失败（见下），出牌者获胜。
 * 打出的是倒数第二张时先打开响应窗口（见 openResponseWindow），效果等窗口
 * 关闭后才结算；万能牌/+4 先等选颜色，选完才开窗口（见 chooseColor）。
 * 7/0 换牌房规开启时，数字 7 先等打出者选换牌对象（见 chooseSwapTarget），
 * 数字 0 落地时所有手牌沿出牌方向轮换；两种换牌那次出牌都不开有 UNO 要报的窗口
 * （打出者既不需要报也不会被抓），跳牌窗口照常。
 * 跳牌房规开启时，数字牌/功能牌落地后也打开响应窗口（不管有没有人能跳，
 * 避免泄露信息；万能牌和 +4 不开跳牌窗口）；开局翻出的首张不走这里。
 * actorIndex 是打出者的座位下标（跳牌时与轮到的座位不同，普通出牌可省略）。
 * stackDrawCount 是叠加房规下已经累计的张数（叠加动作出牌时传入；普通出牌是 0）：
 * 叠加的 +2 落地后不再让下一位摸牌，而是让下一位带着累计 stackDrawCount + 2
 * 进入等待摸牌回应；叠加的 +4 进入等待选择，选完颜色后按 stackDrawCount + 4 累计。
 * hadColorCardBeforePlay 是 +4 被质疑成败的判定依据（出牌前打出者手里有没有
 * 出牌前当前颜色的牌，见 hasColorCardBeforePlay），要在手牌减一之前算好传入；
 * 出不了 +4 的路径（跳牌）用默认值 false。
 */
function landCard(
  state: MatchState,
  card: Card,
  hands: Card[][],
  stackDrawCount: number,
  actorIndex: number = state.currentPlayerIndex,
  hadColorCardBeforePlay: boolean = false,
): MatchResult {
  const playerId = state.players[actorIndex]?.playerId ?? "";
  const discardPile = [...state.discardPile, { ...card }];
  // 叠加动作（stackDrawCount > 0）打出的牌带叠加标记和落地后的累计张数，
  // 界面的「叠加 +2/+4，累计要摸 N 张」文案直接用事件里的字段，不再依赖
  // 此刻视图里有没有待摸数（跳牌开启时叠加的 +2 先开响应窗口，视图里没有）；
  // 普通打出不带这两个字段（累计 2 的链头 +2 按普通出牌展示）。
  // 叠加只能出 +2/+4（见 canStackCard），其它牌种不会走到叠加路径。
  const playedEvent: MatchEvent =
    stackDrawCount > 0
      ? {
          type: "played",
          playerId,
          card: { ...card },
          stacked: true,
          drawCount:
            card.kind === "draw_two"
              ? stackDrawCount + 2
              : card.kind === "wild_draw_four"
                ? stackDrawCount + 4
                : stackDrawCount,
        }
      : { type: "played", playerId, card: { ...card } };
  const events: MatchEvent[] = [playedEvent];
  const actorHand = hands[actorIndex] ?? [];
  const handIsEmpty = actorHand.length === 0;
  // 打出了倒数第二张（手牌正好剩 1 张），或跳牌开启且落地的是数字牌/功能牌：
  // 先打开响应窗口，效果等窗口关闭后结算
  const opensWindow =
    !handIsEmpty &&
    (actorHand.length === 1 ||
      (state.houseRules.jumpIn && isNumberOrActionCard(card)));
  if (handIsEmpty && card.kind !== "wild_draw_four") {
    return {
      ok: true,
      match: nextState(state, {
        phase: "finished",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        result: {
          winnerId: playerId,
          rankings: rankingsOf(state, hands),
        },
      }),
      events: [
        ...events,
        {
          type: "finished",
          winnerId: playerId,
          rankings: rankingsOf(state, hands),
        },
      ],
    };
  }
  if (card.kind === "number") {
    if (state.houseRules.sevenZero && card.value === 7) {
      // 7/0 换牌：打出 7 后先等打出者选换牌对象（牌已上弃牌堆顶、手牌已减一、
      // 颜色已是这张 7 的颜色），选定后交换整手牌再按数字牌落地（见 chooseSwapTarget）。
      // 最后一张 7 在上面的结束分支直接获胜，不会走到这里。
      return {
        ok: true,
        match: nextState(state, {
          phase: "awaiting_choice",
          hands,
          drawPile: [...state.drawPile],
          discardPile,
          // 跳牌打进来的 7 也走这里：轮次先转到打出者（选对象的人）
          currentPlayerIndex: actorIndex,
          currentColor: card.color,
          pendingChoice: {
            kind: "swap_target",
            card: { ...card },
            actorIndex,
          },
        }),
        events,
      };
    }
    if (state.houseRules.sevenZero && card.value === 0) {
      // 7/0 换牌：打出 0 时所有手牌沿出牌方向轮换（每个人的手牌传给他的下一位），
      // 换完再开窗口/结算。最后一张 0 在上面的结束分支直接获胜，不会走到这里。
      const playerCount = state.players.length;
      const rotated: Card[][] = state.players.map(() => []);
      for (let seat = 0; seat < playerCount; seat += 1) {
        rotated[stepFrom(state.direction, playerCount, seat)] = [
          ...(hands[seat] ?? []),
        ];
      }
      const rotatedEvents: MatchEvent[] = [
        ...events,
        { type: "hands_rotated", direction: state.direction },
      ];
      // 换牌那次出牌不开有 UNO 要报的窗口（打出者既不需要报也不会被抓）；
      // 跳牌窗口照常打开，但窗口里没有报/抓 UNO 的动作
      if (state.houseRules.jumpIn) {
        return openResponseWindow(
          state,
          card,
          rotated,
          discardPile,
          rotatedEvents,
          {
            card: { ...card },
            actorIndex,
            unoCalled: false,
            drawFour: null,
            stackDrawCount: 0,
            suppressUno: true,
          },
        );
      }
      return {
        ok: true,
        match: nextState(state, {
          phase: "awaiting_play",
          hands: rotated,
          drawPile: [...state.drawPile],
          discardPile,
          currentPlayerIndex: stepFrom(
            state.direction,
            playerCount,
            actorIndex,
          ),
          currentColor: card.color,
        }),
        events: rotatedEvents,
      };
    }
    if (opensWindow) {
      return openResponseWindow(state, card, hands, discardPile, events, {
        card: { ...card },
        actorIndex,
        unoCalled: false,
        drawFour: null,
        stackDrawCount,
        suppressUno: false,
      });
    }
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        currentPlayerIndex: stepFrom(
          state.direction,
          state.players.length,
          actorIndex,
        ),
        currentColor: card.color,
      }),
      events,
    };
  }
  if (isWildCard(card)) {
    // 万能牌/+4：先等打出者选颜色（牌已在弃牌堆顶、手牌已减一），选完才结算效果。
    // 记住打出之前的当前颜色；+4 的质疑成败由调用方在手牌减一之前算好的判定
    // 依据（出牌前手里有没有这个颜色的牌，见 hasColorCardBeforePlay）决定，
    // 只存在对局状态里，不进任何视图。出牌者把 +4 作为最后一张打出时手里没有
    // 别的牌，质疑必然失败：质疑者摸 6 张并跳过回合，出牌者获胜（见 challengeDrawFour）。
    const previousColor = state.currentColor;
    const challengeable =
      card.kind === "wild_draw_four" &&
      previousColor !== null &&
      hadColorCardBeforePlay;
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_choice",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        currentColor: null,
        pendingChoice: {
          kind: "color",
          card: { ...card },
          actorIndex,
          advanceAfterChoice: true,
          previousColor,
          challengeable,
          stackDrawCount,
        },
      }),
      events,
    };
  }
  if (!isActionCard(card)) {
    // 能走到这里的只有功能牌、万能牌和 +4
    throw new Error("对局状态不完整");
  }
  if (opensWindow) {
    return openResponseWindow(state, card, hands, discardPile, events, {
      card: { ...card },
      actorIndex,
      unoCalled: false,
      drawFour: null,
      stackDrawCount,
      suppressUno: false,
    });
  }
  if (card.kind === "draw_two" && state.houseRules.stacking) {
    // 开启叠加时 +2 落地不再直接让下一位摸牌：落地换色后，下一位带着累计
    // stackDrawCount + 2 张进入等待摸牌回应（+2 不能被质疑）。普通打出的 +2
    // 的 stackDrawCount 是 0（累计 2），叠加的 +2 带着之前的累计。首张翻出的
    // +2 不走这里：没有出牌者，直接结算，见 createMatch。
    const victim = stepFrom(state.direction, state.players.length, actorIndex);
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_draw_response",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        currentPlayerIndex: victim,
        currentColor: card.color,
        pendingDrawCount: stackDrawCount + 2,
      }),
      events,
    };
  }
  const resolved = resolveActionCard(
    card,
    state.players,
    state.direction,
    actorIndex,
    hands,
    [...state.drawPile],
    discardPile,
    state.rng,
  );
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands: resolved.hands,
      drawPile: resolved.drawPile,
      discardPile: resolved.discardPile,
      rng: resolved.rng,
      currentPlayerIndex: resolved.currentPlayerIndex,
      direction: resolved.direction,
      currentColor: card.color,
    }),
    events: [...events, ...resolved.events],
  };
}

/**
 * 复制全部手牌，然后在指定座位的手牌里按 id 找牌；找不到时返回 null。
 * 返回的 hands 是可以就地修改的副本，hand 是其中该座位的那份手牌。
 */
function copyHandsAndFindCard(
  state: MatchState,
  index: number,
  cardId: string,
): { hands: Card[][]; hand: Card[]; position: number; card: Card } | null {
  const hands = state.hands.map((hand) => [...hand]);
  const hand = hands[index] ?? [];
  const position = hand.findIndex((card) => card.id === cardId);
  if (position < 0) {
    return null;
  }
  return { hands, hand, position, card: hand[position]! };
}

/**
 * 「从手里移除那张牌、让它落地」的公共收尾：+4 的质疑判定依据（出牌前手里
 * 有没有当前颜色的牌，见 hasColorCardBeforePlay）在手牌减一之前算好并传给
 * landCard。普通出牌、叠加、出摸到的牌和跳牌四条出牌路径共用它，「最后一张
 * +4 的质疑」的判定只在这里算一次，不会分叉；跳牌出不了 +4（见
 * matchesTopForJump），算出来的判定依据用不到，结果与默认 false 一致。
 */
function removeAndLandCard(
  state: MatchState,
  hands: Card[][],
  hand: Card[],
  position: number,
  card: Card,
  stackDrawCount: number,
  actorIndex: number,
): MatchResult {
  // +4 的质疑判定依据（出牌前手里有没有当前颜色的牌）在手牌减一之前算好
  const hadColorCardBeforePlay = hasColorCardBeforePlay(
    hand,
    state.currentColor,
  );
  hand.splice(position, 1);
  return landCard(
    state,
    card,
    hands,
    stackDrawCount,
    actorIndex,
    hadColorCardBeforePlay,
  );
}

/** 出一张手里的牌：核对合法性后落地并结算 */
function playFromHand(
  state: MatchState,
  index: number,
  cardId: string,
): MatchResult {
  const found = copyHandsAndFindCard(state, index, cardId);
  if (found === null) {
    return { ok: false, reason: "unknown_card" };
  }
  if (!canPlayCard(found.card, state.currentColor, topOf(state.discardPile))) {
    return { ok: false, reason: "illegal_card" };
  }
  return removeAndLandCard(
    state,
    found.hands,
    found.hand,
    found.position,
    found.card,
    0,
    state.currentPlayerIndex,
  );
}

/**
 * 叠加（等待摸牌回应阶段、开启叠加房规时）：出一张 +2 或 +4 把累计张数转给
 * 下一位。顶牌是 +2 时 +2 和 +4 都能接；顶牌是 +4 时只有 +4 能接（配对见
 * canStackCard）；万能牌不能用来叠加；叠加不要求颜色相同。上一张 +4 是
 * 出牌者的最后一张时不能叠加（illegal_card）：等待摸牌回应只有质疑和接受
 * 摸牌，出牌者要么被质疑收回、要么获胜。叠加的 +2 落地后累计 +2、轮到
 * 下一位、仍在等待摸牌回应；叠加的 +4 先进入等待选择，选完颜色后累计 +4、
 * 下一位进入等待摸牌回应并可以质疑这张 +4（判定依据与普通打出的 +4 相同）。
 * 房规关闭时这个动作不合法（wrong_phase），与没有这个动作一样。
 */
function stackCard(
  state: MatchState,
  index: number,
  cardId: string,
): MatchResult {
  if (!state.houseRules.stacking) {
    return { ok: false, reason: "wrong_phase" };
  }
  const found = copyHandsAndFindCard(state, index, cardId);
  if (found === null) {
    return { ok: false, reason: "unknown_card" };
  }
  if (!canStackCard(found.card, state)) {
    return { ok: false, reason: "illegal_card" };
  }
  // 上一张 +4 是出牌者的最后一张时不能叠加：他只能被质疑或接受摸牌
  if (stackBlockedByLastPlusFour(state)) {
    return { ok: false, reason: "illegal_card" };
  }
  return removeAndLandCard(
    state,
    found.hands,
    found.hand,
    found.position,
    found.card,
    state.pendingDrawCount,
    index,
  );
}

/**
 * 跳牌（响应窗口阶段、跳牌房规开启时）：打出一张与弃牌堆顶完全相同的牌
 * （数字牌同色同数字，功能牌同色同种类；万能牌和 +4 不能用来跳）。
 * 只有窗口出牌者以外的玩家可以跳（不能跳自己刚打出的牌）；这张牌必须在他手里。
 * 拒绝原因：窗口不能跳（跳牌关闭，或窗口对应的是万能牌/+4）时 wrong_phase；
 * 窗口的出牌者本人 not_your_turn（先于牌面校验——跳的是「别人的窗口」）；
 * 牌不在手里 unknown_card；与顶牌不完全相同 illegal_card。
 * 跳入后牌落地、为这张新顶牌重新打开响应窗口（出牌者变成跳入者）；
 * 跳入者的最后一张直接获胜；效果等窗口关闭后才结算，结算时轮到跳入者的下家。
 * 叠加房规下跳入的 +2 带上窗口里的累计张数（见函数尾部的说明）。
 */
function jumpInPlay(
  state: MatchState,
  index: number,
  cardId: string,
): MatchResult {
  const window = state.responseWindow;
  if (window === null || !windowOpenToJumpIn(state, window)) {
    return { ok: false, reason: "wrong_phase" };
  }
  if (index === window.actorIndex) {
    return { ok: false, reason: "not_your_turn" };
  }
  const found = copyHandsAndFindCard(state, index, cardId);
  if (found === null) {
    return { ok: false, reason: "unknown_card" };
  }
  if (!matchesTopForJump(found.card, topOf(state.discardPile))) {
    return { ok: false, reason: "illegal_card" };
  }
  // 跳入的牌落地时带上窗口里的累计张数（叠加房规）：窗口顶是 +2 时它的 2 张
  // 还没结算（记录在窗口的 stackDrawCount 里，结算时再加 2），跳入取代了这次
  // 结算，不能把累计丢掉——跳入的 +2 落地后累计 = 窗口累计 + 2（窗口那张）+ 2（跳入这张）。
  // 叠加关闭时累计恒为 0，加上窗口那张的 2 也不会被用到（+2 的叠加结算分支要求房规开启）。
  const stackDrawCount =
    window.stackDrawCount +
    (window.card.kind === "draw_two" && state.houseRules.stacking ? 2 : 0);
  return removeAndLandCard(
    state,
    found.hands,
    found.hand,
    found.position,
    found.card,
    stackDrawCount,
    index,
  );
}

/**
 * 提交一个动作：返回新对局和发生的事件；非法动作返回拒绝原因，不抛异常，
 * 也不修改传入的对局。playerId 不在座位列表里时抛错（与 getView 同样的做法）。
 */
export function submitAction(
  match: Match,
  playerId: string,
  action: MatchAction,
): MatchResult {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  // 报 UNO 和抓 UNO 只在响应窗口内合法（处理函数对不在窗口的情况回 wrong_phase）；
  // 抓 UNO 提交者正是没轮到的玩家，所以这两个动作不按轮次拒。
  if (action.type === "call_uno") {
    return callUno(state, index);
  }
  if (action.type === "catch_uno") {
    return catchUno(state, index, action.targetPlayerId);
  }
  if (state.phase === "response_window") {
    // 响应窗口：跳牌房规开启时 play 按跳牌校验（窗口的出牌者本人不能跳），
    // 打出者报 UNO、其他人抓 UNO，其余动作一律 wrong_phase。
    if (action.type === "play") {
      return jumpInPlay(state, index, action.cardId);
    }
    return { ok: false, reason: "wrong_phase" };
  }
  if (
    state.phase !== "awaiting_play" &&
    state.phase !== "awaiting_play_drawn" &&
    state.phase !== "awaiting_choice" &&
    state.phase !== "awaiting_draw_response"
  ) {
    return { ok: false, reason: "wrong_phase" };
  }
  if (index !== state.currentPlayerIndex) {
    return { ok: false, reason: "not_your_turn" };
  }
  if (state.phase === "awaiting_play") {
    if (action.type === "play") {
      return playFromHand(state, index, action.cardId);
    }
    if (action.type === "draw") {
      return drawFromPile(state, index);
    }
    return { ok: false, reason: "wrong_phase" };
  }
  if (state.phase === "awaiting_play_drawn") {
    if (action.type === "play_drawn") {
      return playDrawnCard(state, index, action.cardId);
    }
    if (action.type === "keep_drawn") {
      return {
        ok: true,
        match: nextState(state, {
          phase: "awaiting_play",
          hands: state.hands.map((hand) => [...hand]),
          drawPile: [...state.drawPile],
          discardPile: [...state.discardPile],
          currentPlayerIndex: advanceTurn(state),
        }),
        events: [],
      };
    }
    return { ok: false, reason: "wrong_phase" };
  }
  if (state.phase === "awaiting_choice") {
    // 等待选择有两种原因：万能牌/+4 的选颜色、7/0 换牌的选换牌对象。
    // 不是这个阶段该选的东西一律 wrong_phase（选自己的/不存在的对象在
    // chooseSwapTarget 里按抓 UNO 的做法拒绝）。
    const pending = state.pendingChoice;
    if (pending === null) {
      throw new Error("对局状态不完整");
    }
    if (action.type === "choose_color") {
      if (pending.kind !== "color") {
        return { ok: false, reason: "wrong_phase" };
      }
      return chooseColor(state, action.color);
    }
    if (action.type === "choose_swap_target") {
      if (pending.kind !== "swap_target") {
        return { ok: false, reason: "wrong_phase" };
      }
      return chooseSwapTarget(state, action.targetPlayerId);
    }
    return { ok: false, reason: "wrong_phase" };
  }
  if (state.phase === "awaiting_draw_response") {
    if (action.type === "challenge") {
      return challengeDrawFour(state);
    }
    if (action.type === "stack") {
      return stackCard(state, index, action.cardId);
    }
    if (action.type === "accept_draw") {
      return acceptDraw(state);
    }
    return { ok: false, reason: "wrong_phase" };
  }
  return { ok: false, reason: "wrong_phase" };
}

/**
 * 响应窗口到期：没报 UNO 也没人抓（或抓失败了）都算安全，没有任何惩罚，
 * 窗口关闭并结算窗口里那张牌的效果。窗口的计时由调用方（服务器）负责，
 * 到了就调用这个函数；不处于响应窗口阶段时返回 wrong_phase，状态不变。
 */
export function expireResponseWindow(match: Match): MatchResult {
  const state = match[stateKey];
  if (state.phase !== "response_window" || state.responseWindow === null) {
    return { ok: false, reason: "wrong_phase" };
  }
  return settleWindowEffect(state, []);
}

/**
 * 报 UNO（响应窗口阶段）：只有打出者本人可以，而且只能报一次；其它情况一律
 * wrong_phase（不在窗口、不是打出者、已经报过）。报了就安全：产生 uno_called。
 * 窗口在到期前关闭的唯一条件是「窗口里不再有任何人的合法动作」：跳牌房规
 * 开启且顶牌可跳时报完还有别人的跳牌动作（窗口保持打开，抓 UNO 自此必失败）；
 * 否则没有别的窗口内动作可做了，窗口立即关闭并结算这张牌。
 */
function callUno(state: MatchState, index: number): MatchResult {
  const window = state.responseWindow;
  if (
    window === null ||
    index !== window.actorIndex ||
    window.unoCalled ||
    // 不是有 UNO 要报的窗口（跳牌窗口、换牌那次出牌）
    !window.unoPending
  ) {
    return { ok: false, reason: "wrong_phase" };
  }
  const unoCalled: MatchEvent = {
    type: "uno_called",
    playerId: state.players[window.actorIndex]?.playerId ?? "",
  };
  const called = { ...state, responseWindow: { ...window, unoCalled: true } };
  if (windowOpenToJumpIn(state, window)) {
    return {
      ok: true,
      match: { [stateKey]: called },
      events: [unoCalled],
    };
  }
  return settleWindowEffect(called, [unoCalled]);
}

/**
 * 响应窗口关闭（报 UNO、抓 UNO 成功或到期）后结算窗口里那张牌的效果：
 * 与 landCard 不开窗口时的结算完全一致——数字牌和万能牌轮到下一位；
 * 跳过/反转/未开叠加的 +2 结算功能牌效果；开启叠加的 +2 让下一位带着
 * 累计进入等待摸牌回应；+4 让下一位带着累计进入等待摸牌回应并可质疑。
 * priorEvents 是这次关闭里先产生的事件（uno_called、uno_caught、drew 等），
 * 排在效果事件之前。
 */
function settleWindowEffect(
  state: MatchState,
  priorEvents: MatchEvent[],
): MatchResult {
  const window = state.responseWindow;
  if (window === null) {
    throw new Error("对局状态不完整");
  }
  const card = window.card;
  const hands = state.hands.map((hand) => [...hand]);
  if (card.kind === "number" || card.kind === "wild") {
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play",
        hands,
        drawPile: [...state.drawPile],
        discardPile: [...state.discardPile],
        currentPlayerIndex: stepFrom(
          state.direction,
          state.players.length,
          window.actorIndex,
        ),
      }),
      events: priorEvents,
    };
  }
  if (card.kind === "wild_draw_four") {
    if (window.drawFour === null) {
      throw new Error("对局状态不完整");
    }
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_draw_response",
        hands,
        drawPile: [...state.drawPile],
        discardPile: [...state.discardPile],
        currentPlayerIndex: stepFrom(
          state.direction,
          state.players.length,
          window.actorIndex,
        ),
        pendingDrawCount: window.stackDrawCount + 4,
        pendingDrawFour: {
          actorIndex: window.actorIndex,
          previousColor: window.drawFour.previousColor,
          challengeable: window.drawFour.challengeable,
        },
      }),
      events: priorEvents,
    };
  }
  if (card.kind === "draw_two" && state.houseRules.stacking) {
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_draw_response",
        hands,
        drawPile: [...state.drawPile],
        discardPile: [...state.discardPile],
        currentPlayerIndex: stepFrom(
          state.direction,
          state.players.length,
          window.actorIndex,
        ),
        pendingDrawCount: window.stackDrawCount + 2,
      }),
      events: priorEvents,
    };
  }
  if (!isActionCard(card)) {
    throw new Error("对局状态不完整");
  }
  const resolved = resolveActionCard(
    card,
    state.players,
    state.direction,
    window.actorIndex,
    hands,
    [...state.drawPile],
    [...state.discardPile],
    state.rng,
  );
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands: resolved.hands,
      drawPile: resolved.drawPile,
      discardPile: resolved.discardPile,
      rng: resolved.rng,
      currentPlayerIndex: resolved.currentPlayerIndex,
      direction: resolved.direction,
    }),
    events: [...priorEvents, ...resolved.events],
  };
}

/**
 * 抓 UNO（响应窗口阶段）：只有打出者以外的玩家可以，targetPlayerId 必须是
 * 这次窗口的打出者；其它情况一律 wrong_phase（不在窗口、打出者抓自己、
 * targetPlayerId 不对）。打出者还没报 UNO 时抓成功：打出者罚摸 2 张（重洗
 * 规则与摸牌一致）；已经报过了抓失败：没有任何惩罚，窗口保持打开。
 * 窗口在到期前关闭的唯一条件是「窗口里不再有任何人的合法动作」：抓成功后
 * UNO 已决（unoPending 置 false，不能再抓、打出者不能补报），跳牌房规开启
 * 且顶牌可跳时窗口里还有别人的跳牌动作——窗口保持打开，效果等窗口到期才
 * 结算；否则窗口立即关闭并结算这张牌。
 */
function catchUno(
  state: MatchState,
  index: number,
  targetPlayerId: string,
): MatchResult {
  const window = state.responseWindow;
  if (
    window === null ||
    index === window.actorIndex ||
    // 不是有 UNO 要报的窗口（跳牌窗口、换牌那次出牌）抓不了 UNO
    !window.unoPending
  ) {
    return { ok: false, reason: "wrong_phase" };
  }
  const actorId = state.players[window.actorIndex]?.playerId ?? "";
  if (targetPlayerId !== actorId) {
    return { ok: false, reason: "wrong_phase" };
  }
  const byPlayerId = state.players[index]?.playerId ?? "";
  if (window.unoCalled) {
    return {
      ok: true,
      match: { [stateKey]: state },
      events: [
        { type: "uno_catch_failed", byPlayerId, targetPlayerId: actorId },
      ],
    };
  }
  const outcome = drawCards(
    2,
    state.hands.map((hand) => [...hand]),
    window.actorIndex,
    [...state.drawPile],
    [...state.discardPile],
    state.rng,
  );
  const drawEvent: MatchEvent = drawOutcomeEvent(actorId, outcome.drawn);
  const caughtEvents: MatchEvent[] = [
    { type: "uno_caught", playerId: actorId, byPlayerId },
    drawEvent,
  ];
  const punished: MatchState = {
    ...state,
    hands: outcome.hands,
    drawPile: outcome.drawPile,
    discardPile: outcome.discardPile,
    rng: outcome.rng,
  };
  if (windowOpenToJumpIn(state, window)) {
    return {
      ok: true,
      match: {
        [stateKey]: {
          ...punished,
          responseWindow: { ...window, unoPending: false },
        },
      },
      events: caughtEvents,
    };
  }
  return settleWindowEffect(punished, caughtEvents);
}

/**
 * 质疑（等待摸牌回应阶段）：只对由 +4 造成的等待摸牌回应有效，而且必须还在
 * 这个阶段里（「接受摸牌」之后阶段已过，质疑自然不合法）。判定依据是出 +4 的
 * 那一刻出牌者手里有没有「出牌前的当前颜色」的牌——存在对局状态里，视图看不到。
 * 质疑成功：那张 +4 从弃牌堆顶回到出牌者手牌，出牌者再摸 4 张（重洗规则与摸牌
 * 一致），当前颜色恢复为出 +4 之前的颜色，质疑者照常行动（轮到他不变）。
 * 质疑失败：质疑者摸「累计张数 + 2」张并失去回合；+4 留在弃牌堆顶、当前颜色
 * 不变。+4 是出牌者的最后一张时他出牌前手里没有别的牌，质疑必然失败（见
 * landCard 的判定）：质疑者摸 6 张并跳过回合，出牌者获胜，对局结束。
 */
function challengeDrawFour(state: MatchState): MatchResult {
  const pending = state.pendingDrawFour;
  if (pending === null) {
    // 摸牌不是 +4 造成的（例如之后开启叠加时的 +2）：质疑不合法
    return { ok: false, reason: "wrong_phase" };
  }
  const challengerId = state.players[state.currentPlayerIndex]?.playerId ?? "";
  const accusedId = state.players[pending.actorIndex]?.playerId ?? "";
  const challengedEvent: MatchEvent = {
    type: "challenged",
    challengerId,
    accusedId,
    success: pending.challengeable,
  };
  const hands = state.hands.map((hand) => [...hand]);
  if (pending.challengeable) {
    // 质疑成功：弃牌堆顶的 +4 回到出牌者手牌，当前颜色恢复为出 +4 之前的颜色
    const discardPile = [...state.discardPile];
    const returned = takeTop(discardPile);
    (hands[pending.actorIndex] ?? []).push({ ...returned });
    const outcome = drawCards(
      4,
      hands,
      pending.actorIndex,
      [...state.drawPile],
      discardPile,
      state.rng,
    );
    const drawEvent: MatchEvent = drawOutcomeEvent(accusedId, outcome.drawn);
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play",
        hands: outcome.hands,
        drawPile: outcome.drawPile,
        discardPile: outcome.discardPile,
        rng: outcome.rng,
        currentColor: pending.previousColor,
      }),
      events: [
        challengedEvent,
        {
          type: "wild_draw_four_returned",
          playerId: accusedId,
          color: pending.previousColor,
        },
        drawEvent,
      ],
    };
  }
  // 质疑失败：质疑者摸「累计张数 + 2」张（单独一张 +4 时就是 4 + 2 = 6；
  // 叠加链上按当前累计值加 2），失去回合轮到他的下一位。
  // +4 是出牌者的最后一张时质疑也必然失败（出牌前手里没有别的牌，见 landCard）：
  // 摸完后出牌者手牌仍为 0，对局结束、他是获胜者。
  const outcome = drawCards(
    state.pendingDrawCount + 2,
    hands,
    state.currentPlayerIndex,
    [...state.drawPile],
    [...state.discardPile],
    state.rng,
  );
  const drawEvent: MatchEvent = drawOutcomeEvent(challengerId, outcome.drawn);
  if ((outcome.hands[pending.actorIndex] ?? []).length === 0) {
    const actorId = state.players[pending.actorIndex]?.playerId ?? "";
    const finished: MatchOutcome = {
      winnerId: actorId,
      rankings: rankingsOf(state, outcome.hands),
    };
    return {
      ok: true,
      match: nextState(state, {
        phase: "finished",
        hands: outcome.hands,
        drawPile: outcome.drawPile,
        discardPile: outcome.discardPile,
        rng: outcome.rng,
        result: finished,
      }),
      events: [
        challengedEvent,
        drawEvent,
        {
          type: "finished",
          winnerId: finished.winnerId,
          // 事件里放一份拷贝：改返回的事件不影响状态里的 result
          rankings: finished.rankings.map((ranking) => ({ ...ranking })),
        },
      ],
    };
  }
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands: outcome.hands,
      drawPile: outcome.drawPile,
      discardPile: outcome.discardPile,
      rng: outcome.rng,
      currentPlayerIndex: advanceTurn(state),
    }),
    // 质疑失败除了摸牌还失去回合：带被跳过的质疑者，界面能显示「被跳过」的
    // 结果（对局结束的分支没有下一位，不发）
    events: [
      challengedEvent,
      drawEvent,
      { type: "skipped", playerId: challengerId },
    ],
  };
}

/**
 * 万能牌和 +4 落地前的选颜色：更新当前颜色、产生 color_chosen 事件，
 * 然后结算待落地那张牌的效果——万能牌轮到下一位；开局翻出的首张不把回合
 * 交给下一位，仍由起始玩家接着出牌。颜色不在四种颜色里时抛错（调用方传入的动作类型不合法）。
 * 只在等待选颜色的阶段调用（7/0 换牌的选对象见 chooseSwapTarget）。
 */
function chooseColor(state: MatchState, color: Color): MatchResult {
  const pending = state.pendingChoice;
  if (pending === null || pending.kind !== "color") {
    throw new Error("对局状态不完整");
  }
  if (!COLORS.includes(color)) {
    throw new Error(`未知的颜色：${String(color)}`);
  }
  const playerId = state.players[pending.actorIndex]?.playerId ?? "";
  const events: MatchEvent[] = [{ type: "color_chosen", playerId, color }];
  if ((state.hands[pending.actorIndex] ?? []).length === 1) {
    // 打出的是倒数第二张的万能牌/+4：选完颜色先打开响应窗口，
    // 结算（轮到下一位，或 +4 让下一位进入等待摸牌回应）等窗口关闭后进行。
    // +4 的质疑判定依据（打出那一刻的事实）一起带进窗口。
    return {
      ok: true,
      match: nextState(state, {
        phase: "response_window",
        hands: state.hands.map((hand) => [...hand]),
        drawPile: [...state.drawPile],
        discardPile: [...state.discardPile],
        currentColor: color,
        responseWindow: {
          card: { ...pending.card },
          actorIndex: pending.actorIndex,
          unoCalled: false,
          // 这里的窗口只为 UNO 打开（打出的是倒数第二张，见上面的分支条件）
          unoPending: true,
          drawFour:
            pending.card.kind === "wild_draw_four" &&
            pending.previousColor !== null
              ? {
                  previousColor: pending.previousColor,
                  challengeable: pending.challengeable,
                }
              : null,
          stackDrawCount: pending.stackDrawCount,
          suppressUno: false,
        },
      }),
      events,
    };
  }
  if (pending.card.kind === "wild_draw_four") {
    // +4：选完颜色轮到下一位，并让他进入等待摸牌回应（普通打出的摸 4 张，
    // 叠加的摸 pending.stackDrawCount + 4 张）。
    // 质疑成败的判定依据（出 +4 时的手牌事实）一起带进这个阶段；
    // 没有打出前的颜色说明状态不完整（首张 +4 不会落地，开局就重洗重翻）
    if (pending.previousColor === null) {
      throw new Error("对局状态不完整");
    }
    const victim = stepFrom(
      state.direction,
      state.players.length,
      pending.actorIndex,
    );
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_draw_response",
        hands: state.hands.map((hand) => [...hand]),
        drawPile: [...state.drawPile],
        discardPile: [...state.discardPile],
        currentColor: color,
        currentPlayerIndex: victim,
        pendingDrawCount: pending.stackDrawCount + 4,
        pendingDrawFour: {
          actorIndex: pending.actorIndex,
          previousColor: pending.previousColor,
          challengeable: pending.challengeable,
        },
      }),
      events,
    };
  }
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands: state.hands.map((hand) => [...hand]),
      drawPile: [...state.drawPile],
      discardPile: [...state.discardPile],
      currentColor: color,
      currentPlayerIndex: pending.advanceAfterChoice
        ? stepFrom(state.direction, state.players.length, pending.actorIndex)
        : state.currentPlayerIndex,
    }),
    events,
  };
}

/**
 * 选定 7/0 换牌的对象（等待选择阶段、7/0 换牌房规打出 7 之后）：打出者和
 * 选定玩家交换整手牌（打出者拿到对方的整手牌，对方拿到他打出 7 后剩下的牌），
 * 产生 hands_swapped 事件（不含手牌内容）。之后这张 7 才算落地，与普通数字牌
 * 的结算一致：跳牌房规开启时照常打开响应窗口（换牌那次出牌不开有 UNO 要报的窗口，
 * 窗口里没有报/抓 UNO，见 PendingWindow.suppressUno），否则轮到打出者的
 * 下一位。只能选别的玩家：目标不存在或选了自己都拒绝（与抓 UNO 的
 * targetPlayerId 一样回 wrong_phase）；不轮到的玩家在入口被拒为 not_your_turn。
 */
function chooseSwapTarget(
  state: MatchState,
  targetPlayerId: string,
): MatchResult {
  const pending = state.pendingChoice;
  if (pending === null || pending.kind !== "swap_target") {
    throw new Error("对局状态不完整");
  }
  const targetIndex = state.players.findIndex(
    (player) => player.playerId === targetPlayerId,
  );
  if (targetIndex < 0 || targetIndex === pending.actorIndex) {
    return { ok: false, reason: "wrong_phase" };
  }
  const hands = state.hands.map((hand) => [...hand]);
  const actorHand = hands[pending.actorIndex] ?? [];
  const targetHand = hands[targetIndex] ?? [];
  hands[pending.actorIndex] = targetHand;
  hands[targetIndex] = actorHand;
  const swapEvents: MatchEvent[] = [
    {
      type: "hands_swapped",
      playerId: state.players[pending.actorIndex]?.playerId ?? "",
      targetPlayerId,
    },
  ];
  const card = pending.card;
  if (state.houseRules.jumpIn) {
    // 跳牌窗口照常为这张 7 打开；换牌那次出牌不开有 UNO 要报的窗口
    const opened = openResponseWindow(
      state,
      card,
      hands,
      [...state.discardPile],
      swapEvents,
      {
        card: { ...card },
        actorIndex: pending.actorIndex,
        unoCalled: false,
        drawFour: null,
        stackDrawCount: 0,
        suppressUno: true,
      },
    );
    if (!opened.ok) {
      throw new Error("对局状态不完整");
    }
    return { ok: true, match: opened.match, events: swapEvents };
  }
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands,
      drawPile: [...state.drawPile],
      discardPile: [...state.discardPile],
      currentPlayerIndex: stepFrom(
        state.direction,
        state.players.length,
        pending.actorIndex,
      ),
      // 当前颜色已在打出 7 时更新为这张 7 的颜色，交换不动摇它
    }),
    events: swapEvents,
  };
}

/**
 * 接受摸牌（等待摸牌回应阶段）：摸掉该摸的张数（摸牌堆空先重洗弃牌堆并保留顶牌，
 * 与摸牌动作一致；摸不到也照样失去回合），产生 drew 事件（一张没摸到是 no_draw），
 * 失去回合并轮到他的下一位。+4 是出牌者的最后一张时，摸完后出牌者手牌仍为 0，
 * 对局结束、他是获胜者。
 */
function acceptDraw(state: MatchState): MatchResult {
  const count = state.pendingDrawCount;
  if (count <= 0) {
    throw new Error("对局状态不完整");
  }
  const pending = state.pendingDrawFour;
  const playerId = state.players[state.currentPlayerIndex]?.playerId ?? "";
  const outcome = drawCards(
    count,
    state.hands.map((hand) => [...hand]),
    state.currentPlayerIndex,
    [...state.drawPile],
    [...state.discardPile],
    state.rng,
  );
  const drawEvent: MatchEvent = drawOutcomeEvent(playerId, outcome.drawn);
  // +4 是出牌者的最后一张：接受摸牌后对局结束，他是获胜者
  if (
    pending !== null &&
    (outcome.hands[pending.actorIndex] ?? []).length === 0
  ) {
    const actorId = state.players[pending.actorIndex]?.playerId ?? "";
    const finished: MatchOutcome = {
      winnerId: actorId,
      rankings: rankingsOf(state, outcome.hands),
    };
    return {
      ok: true,
      match: nextState(state, {
        phase: "finished",
        hands: outcome.hands,
        drawPile: outcome.drawPile,
        discardPile: outcome.discardPile,
        rng: outcome.rng,
        result: finished,
      }),
      events: [
        drawEvent,
        {
          type: "finished",
          winnerId: finished.winnerId,
          // 事件里放一份拷贝：改返回的事件不影响状态里的 result
          rankings: finished.rankings.map((ranking) => ({ ...ranking })),
        },
      ],
    };
  }
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands: outcome.hands,
      drawPile: outcome.drawPile,
      discardPile: outcome.discardPile,
      rng: outcome.rng,
      currentPlayerIndex: advanceTurn(state),
    }),
    events: [drawEvent],
  };
}

/** 摸一张：摸牌堆空时先重洗弃牌堆（保留顶牌）；两堆都空时摸牌不生效，回合结束 */
function drawFromPile(state: MatchState, index: number): MatchResult {
  let rng = state.rng;
  let drawPile = [...state.drawPile];
  let discardPile = [...state.discardPile];
  if (drawPile.length === 0) {
    const reshuffled = reshuffleDiscardIntoDraw(discardPile, rng);
    if (reshuffled !== null) {
      rng = reshuffled.rng;
      drawPile = reshuffled.drawPile;
      discardPile = reshuffled.discardPile;
    }
    // 重洗不了（两堆都空）：摸牌堆保持为空，下面 pop 不到牌、发 no_draw
  }
  const card = drawPile.pop();
  const playerId = state.players[index]?.playerId ?? "";
  const hands = state.hands.map((hand) => [...hand]);
  if (card === undefined) {
    // 两堆都空：摸牌不生效，回合直接结束
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play",
        hands,
        drawPile,
        discardPile,
        rng,
        currentPlayerIndex: advanceTurn(state),
      }),
      events: [{ type: "no_draw", playerId }],
    };
  }
  (hands[index] ?? []).push({ ...card });
  const events: MatchEvent[] = [{ type: "drew", playerId, count: 1 }];
  if (canPlayCard(card, state.currentColor, topOf(discardPile))) {
    // 摸到的牌能出：进入等待出摸到的牌阶段，仍轮到他
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play_drawn",
        hands,
        drawPile,
        discardPile,
        rng,
        drawnCard: { ...card },
      }),
      events,
    };
  }
  // 摸到的牌不能出：回合直接结束
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands,
      drawPile,
      discardPile,
      rng,
      currentPlayerIndex: advanceTurn(state),
    }),
    events,
  };
}

/** 出刚摸到的那张牌：cardId 不是它时拒绝；落地后结算效果并轮到下一位 */
function playDrawnCard(
  state: MatchState,
  index: number,
  cardId: string,
): MatchResult {
  const drawn = state.drawnCard;
  if (drawn === null) {
    throw new Error("对局状态不完整");
  }
  if (drawn.id !== cardId) {
    return { ok: false, reason: "illegal_card" };
  }
  if (!canPlayCard(drawn, state.currentColor, topOf(state.discardPile))) {
    // 能进入这个阶段的摸到的牌一定当时就能出
    throw new Error("对局状态不完整");
  }
  const found = copyHandsAndFindCard(state, index, drawn.id);
  if (found === null) {
    throw new Error("对局状态不完整");
  }
  return removeAndLandCard(
    state,
    found.hands,
    found.hand,
    found.position,
    drawn,
    0,
    index,
  );
}
