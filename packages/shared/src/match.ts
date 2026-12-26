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
  };
  return { [stateKey]: state };
}

/**
 * 按玩家过滤的只读视图：hand 和 players 都是新建的数组，牌也是副本，
 * 调用方改视图不会影响对局状态；playerId 不在座位列表里时抛错。
 */
export function getView(match: Match, playerId: string): MatchView {
  const state = match[stateKey];
  const index = state.players.findIndex(
    (player) => player.playerId === playerId,
  );
  if (index < 0) {
    throw new Error(`玩家不在对局的座位列表里：${playerId}`);
  }
  const currentPlayer = state.players[state.currentPlayerIndex];
  const discardTop = state.discardPile[state.discardPile.length - 1];
  if (currentPlayer === undefined || discardTop === undefined) {
    throw new Error("对局状态不完整");
  }
  return {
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
  };
}
