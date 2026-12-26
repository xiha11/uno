// 对局：由「随机种子、房规、座位列表」创建的确定性纯函数规则引擎。
// 本段实现「创建对局」和「查询视图」；「查询合法动作」「提交动作」见下一张 ticket，
// 那时沿用这里的发生器状态约定：所有随机数都从 Match 里保存的发生器状态取，
// 取完连同新状态一起返回，不引用任何模块级可变量。

import { createDeck, type Card, type Color } from "./cards.js";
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

/** 出牌方向：forward 沿座位顺序传递，backward 逆座位顺序 */
export type PlayDirection = "forward" | "backward";

/** 玩家提交的动作 */
export type MatchAction =
  | { type: "play"; cardId: string } // 出一张手牌
  | { type: "draw" } // 摸一张
  | { type: "play_drawn"; cardId: string } // 出刚摸到的那张
  | { type: "keep_drawn" }; // 放弃出刚摸到的牌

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

/** 对局里发生的事：界面只靠事件和自己的视图就能展示对局经过 */
export type MatchEvent =
  | { type: "played"; playerId: string; card: Card } // 一张牌落地
  | { type: "drew"; playerId: string; count: number } // 摸到了 count 张牌（不含牌的内容）
  | { type: "no_draw"; playerId: string } // 摸牌堆和弃牌堆都空，没有摸到牌，回合结束
  | { type: "skipped"; playerId: string } // 一名玩家被跳过，失去了回合
  | { type: "direction_reversed"; direction: PlayDirection } // 出牌方向调换后的新方向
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

/** 按玩家过滤的只读视图：自己的手牌完整可见，别人的只有张数，摸牌堆只有张数 */
export interface MatchView {
  phase: MatchPhase;
  /** 轮到谁出牌 */
  currentPlayerId: string;
  direction: PlayDirection;
  /** 当前颜色；万能牌/+4 选色后的生效颜色 */
  currentColor: Color;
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
  currentColor: Color;
  /** 等待出摸到的牌阶段里刚摸到的那张牌；其它阶段是 null */
  drawnCard: Card | null;
}

/** 对局状态的不透明类型：调用方只通过公共函数访问，字段随时可能调整 */
const stateKey = Symbol("uno.match");
export interface Match {
  readonly [stateKey]: MatchState;
}

/** 座位数下限：至少两名玩家才能开始对局 */
const MIN_PLAYERS = 2;
/** 座位数上限：一副 108 张的牌最多发 8 人 */
const MAX_PLAYERS = 8;
/** 每名玩家的起手张数 */
const HAND_SIZE = 7;

/** 取走堆顶的牌；空堆是不可达状态，防御性抛错 */
function takeTop(pile: Card[]): Card {
  const card = pile.pop();
  if (card === undefined) {
    throw new Error("牌堆为空");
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
 * 首张是万能牌或 +4 时放回摸牌堆、重洗、再翻，直到不是这两种为止；
 * 首张的效果（跳过、反转、+2 作用于起始玩家等）由功能牌、万能牌两张 ticket 处理。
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
  for (let round = 0; round < HAND_SIZE; round += 1) {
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

  // 翻首张：万能牌和 +4 放回摸牌堆重洗再翻（此时还没有选颜色的动作）
  const discardPile: Card[] = [];
  let currentColor: Color;
  for (;;) {
    const card = takeTop(drawPile);
    if (card.kind === "wild" || card.kind === "wild_draw_four") {
      drawPile.push(card);
      const reshuffled = shuffle(drawPile, rng);
      rng = reshuffled.rng;
      drawPile = reshuffled.cards;
      continue;
    }
    discardPile.push(card);
    currentColor = card.color;
    break;
  }

  const state: MatchState = {
    phase: "awaiting_play",
    houseRules: { ...options.houseRules },
    rng,
    players,
    hands,
    drawPile,
    discardPile,
    currentPlayerIndex: startDraw.value,
    direction,
    currentColor,
    drawnCard: null,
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
    throw new Error("牌堆为空");
  }
  return card;
}

/**
 * 按玩家过滤的只读视图：hand 和 players 都是新建的数组，牌也是副本，
 * 调用方改视图不会影响对局状态；playerId 不在座位列表里时抛错。
 * drawnCard 只在「等待出摸到的牌」阶段且轮到收视图的玩家本人时存在。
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
  return view;
}

/**
 * 这张牌现在能不能出：与当前颜色同色，或与弃牌堆顶的牌面相同
 * （数字牌对数字、跳过对跳过、反转对反转、+2 对 +2）。
 * 万能牌和 +4 本段还不能出。
 */
function canPlayCard(
  card: Card,
  currentColor: Color,
  discardTop: Card,
): boolean {
  if (card.kind === "wild" || card.kind === "wild_draw_four") {
    return false;
  }
  if (card.color === currentColor) {
    return true;
  }
  if (card.kind === "number") {
    return (
      discardTop.kind === "number" && card.value === discardTop.value
    );
  }
  return discardTop.kind === card.kind;
}

/**
 * 查询该玩家此刻可以提交的动作。
 * 不轮到他、或对局不处于等待他行动的阶段时，返回空数组。
 * 顺序固定：等待出牌阶段先按手牌排序后的顺序列出能出的牌，最后是摸牌；
 * 等待出摸到的牌阶段先出刚摸到的那张，再是放弃。
 */
export function getLegalActions(match: Match, playerId: string): MatchAction[] {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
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
  if (state.phase === "awaiting_play_drawn") {
    const drawn = state.drawnCard;
    if (drawn === null) {
      throw new Error("对局状态不完整");
    }
    return [{ type: "play_drawn", cardId: drawn.id }, { type: "keep_drawn" }];
  }
  return [];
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

/** 沿座位顺序和出牌方向把回合传给下一位 */
function advanceTurn(state: MatchState): number {
  return stepFrom(
    state.direction,
    state.players.length,
    state.currentPlayerIndex,
  );
}

/** 跳过牌（含两人局的反转）的结算：下一位玩家失去回合，轮到他的下一位 */
function resolveSkip(
  state: MatchState,
): { currentPlayerIndex: number; direction: PlayDirection; event: MatchEvent } {
  const count = state.players.length;
  const victim = stepFrom(state.direction, count, state.currentPlayerIndex);
  return {
    currentPlayerIndex: stepFrom(state.direction, count, victim),
    direction: state.direction,
    event: {
      type: "skipped",
      playerId: state.players[victim]?.playerId ?? "",
    },
  };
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
      if (discard.length <= 1) {
        break;
      }
      const top = topOf(discard);
      const reshuffled = shuffle(discard.slice(0, -1), state);
      state = reshuffled.rng;
      pile = reshuffled.cards;
      discard = [top];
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

/** 组装一个新对局状态（所有数组都是新的，不与旧状态共享） */
function nextState(
  state: MatchState,
  changes: Partial<MatchState> & {
    hands: Card[][];
    drawPile: Card[];
    discardPile: Card[];
  },
): Match {
  return { [stateKey]: { ...state, drawnCard: null, ...changes } };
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
 * 一张有颜色的牌落地（hands 里已经移除了这张牌）：产生 played 事件、换当前颜色；
 * 手牌出完则对局结束（功能牌不结算效果），否则结算效果并轮到下一位。
 */
function landCard(
  state: MatchState,
  card: Card,
  hands: Card[][],
): MatchResult {
  const playerId = state.players[state.currentPlayerIndex]?.playerId ?? "";
  const discardPile = [...state.discardPile, { ...card }];
  const events: MatchEvent[] = [
    { type: "played", playerId, card: { ...card } },
  ];
  if ((hands[state.currentPlayerIndex] ?? []).length === 0) {
    return {
      ok: true,
      match: nextState(state, {
        phase: "finished",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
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
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        currentPlayerIndex: advanceTurn(state),
        currentColor: card.color,
      }),
      events,
    };
  }
  // +2（没有开启叠加时）：下一位玩家摸两张并失去回合，轮到他的下一位；
  // 摸牌重洗规则与摸牌动作相同，两堆都空时摸不到，但他仍然失去回合。
  if (card.kind === "draw_two") {
    const count = state.players.length;
    const victim = stepFrom(state.direction, count, state.currentPlayerIndex);
    const outcome = drawCards(
      2,
      hands,
      victim,
      [...state.drawPile],
      [...discardPile],
      state.rng,
    );
    const victimId = state.players[victim]?.playerId ?? "";
    const drawEvent: MatchEvent =
      outcome.drawn > 0
        ? { type: "drew", playerId: victimId, count: outcome.drawn }
        : { type: "no_draw", playerId: victimId };
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play",
        hands: outcome.hands,
        drawPile: outcome.drawPile,
        discardPile: outcome.discardPile,
        rng: outcome.rng,
        currentPlayerIndex: stepFrom(state.direction, count, victim),
        currentColor: card.color,
      }),
      events: [...events, drawEvent],
    };
  }
  // 跳过、反转的结算。两人局的反转等同跳过（方向不变，下一位失去回合）。
  let resolved: {
    currentPlayerIndex: number;
    direction: PlayDirection;
    event: MatchEvent;
  };
  if (card.kind === "reverse" && state.players.length > 2) {
    const direction: PlayDirection =
      state.direction === "forward" ? "backward" : "forward";
    resolved = {
      currentPlayerIndex: stepFrom(
        direction,
        state.players.length,
        state.currentPlayerIndex,
      ),
      direction,
      event: { type: "direction_reversed", direction },
    };
  } else {
    resolved = resolveSkip(state);
  }
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands,
      drawPile: [...state.drawPile],
      discardPile,
      currentPlayerIndex: resolved.currentPlayerIndex,
      direction: resolved.direction,
      currentColor: card.color,
    }),
    events: [...events, resolved.event],
  };
}

/** 出一张手里的牌：核对合法性后落地并结算 */
function playFromHand(
  state: MatchState,
  index: number,
  cardId: string,
): MatchResult {
  const hands = state.hands.map((hand) => [...hand]);
  const hand = hands[index] ?? [];
  const position = hand.findIndex((card) => card.id === cardId);
  if (position < 0) {
    return { ok: false, reason: "unknown_card" };
  }
  const card = hand[position]!;
  if (!canPlayCard(card, state.currentColor, topOf(state.discardPile))) {
    return { ok: false, reason: "illegal_card" };
  }
  hand.splice(position, 1);
  return landCard(state, card, hands);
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
  if (
    state.phase !== "awaiting_play" &&
    state.phase !== "awaiting_play_drawn"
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

/** 摸一张：摸牌堆空时先重洗弃牌堆（保留顶牌）；两堆都空时摸牌不生效，回合结束 */
function drawFromPile(state: MatchState, index: number): MatchResult {
  let rng = state.rng;
  let drawPile = [...state.drawPile];
  let discardPile = [...state.discardPile];
  if (drawPile.length === 0) {
    const top = topOf(discardPile);
    const reshuffled = shuffle(discardPile.slice(0, -1), rng);
    rng = reshuffled.rng;
    drawPile = reshuffled.cards;
    discardPile = [top];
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
  const hands = state.hands.map((hand) => [...hand]);
  const hand = hands[index] ?? [];
  const position = hand.findIndex((card) => card.id === drawn.id);
  if (position < 0) {
    throw new Error("对局状态不完整");
  }
  hand.splice(position, 1);
  return landCard(state, drawn, hands);
}
