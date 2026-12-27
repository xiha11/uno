// 创建对局：洗整副 108 张、每人发 7 张、定起始玩家和出牌方向、翻首张。
// 首张功能牌的效果立即作用在起始玩家身上；收随机种子、返回 Match（随机
// 发生器状态存在 Match 里），不引用任何模块级可变量。

import { createDeck, type Card, type Color } from "../cards.js";
import type { HouseRules } from "../protocol.js";
import { nextRandomInt, type RngState } from "../random.js";
import type { MatchEvent, PlayDirection } from "./types.js";
import { resolveActionCard } from "./effects.js";
import {
  HAND_SIZE,
  MAX_PLAYERS,
  MIN_PLAYERS,
  stateKey,
  type Match,
  type MatchState,
  type PendingChoiceState,
} from "./state.js";
import {
  drawCards,
  drawOutcomeEvent,
  shuffle,
  stepFrom,
  takeTop,
} from "./stateOps.js";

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
      drawOutcomeEvent(players[startDraw.value]?.playerId ?? "", outcome.drawn),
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
