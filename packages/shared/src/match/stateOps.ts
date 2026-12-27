// 对局状态的公共操作：堆顶、座位下标、回合推进、洗牌与重洗、摸牌、名次，
// 以及事件与手牌的复制。

import type { Card } from "../cards.js";
import type { RngState } from "../random.js";
import { nextRandomInt } from "../random.js";
import type { MatchState } from "./state.js";
import type { MatchEvent, MatchRanking, PlayDirection } from "./types.js";

/** 取走堆顶的牌；空堆是不可达状态，防御性抛错 */
export function takeTop(pile: Card[]): Card {
  const card = pile.pop();
  if (card === undefined) {
    throw new Error("摸牌堆或弃牌堆为空");
  }
  return card;
}

/** 堆顶的牌；空堆是不可达状态，防御性抛错 */
export function topOf(pile: ReadonlyArray<Card>): Card {
  const card = pile[pile.length - 1];
  if (card === undefined) {
    throw new Error("弃牌堆为空");
  }
  return card;
}

/** 取座位下标；playerId 不在座位列表里时抛错（与 getView 同样的做法） */
export function seatIndexOf(state: MatchState, playerId: string): number {
  const index = state.players.findIndex(
    (player) => player.playerId === playerId,
  );
  if (index < 0) {
    throw new Error(`玩家不在对局的座位列表里：${playerId}`);
  }
  return index;
}

/** 从某个座位出发，沿给定方向的下一位 */
export function stepFrom(
  direction: PlayDirection,
  count: number,
  index: number,
): number {
  return direction === "forward"
    ? (index + 1) % count
    : (index - 1 + count) % count;
}

/** 沿出牌方向把回合传给下一位 */
export function advanceTurn(state: MatchState): number {
  return stepFrom(
    state.direction,
    state.players.length,
    state.currentPlayerIndex,
  );
}

/** Fisher-Yates 洗牌：返回洗好的新数组和新发生器状态 */
export function shuffle(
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
 * 摸牌堆空时把弃牌堆除顶牌外重洗成新的摸牌堆（顶牌保留在弃牌堆）；
 * 弃牌堆只剩顶牌（无牌可重洗，两堆都空）时返回 null。
 */
export function reshuffleDiscardIntoDraw(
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
export function drawOutcomeEvent(playerId: string, drawn: number): MatchEvent {
  return drawn > 0
    ? { type: "drew", playerId, count: drawn }
    : { type: "no_draw", playerId };
}

/**
 * 给某个座位摸 count 张：摸牌堆空时先把弃牌堆除顶牌外重洗成新的摸牌堆；
 * 两堆都空时剩下的摸不到。传入的手牌、摸牌堆、弃牌堆数组归这里所有，
 * 返回值连同摸到的张数一起给出（摸牌事件由调用方按张数组装）。
 */
export function drawCards(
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

/** 手牌数升序的名次；张数相同时按座位顺序（sort 是稳定排序） */
export function rankingsOf(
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

/** 复制事件（深拷贝其中的牌和名次），调用方改动返回值不影响对局状态 */
export function copyEvent(event: MatchEvent): MatchEvent {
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
 * 复制全部手牌，然后在指定座位的手牌里按 id 找牌；找不到时返回 null。
 * 返回的 hands 是可以就地修改的副本，hand 是其中该座位的那份手牌。
 */
export function copyHandsAndFindCard(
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
