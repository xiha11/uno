// 功能牌（跳过、反转、+2）的结算：给出落地时的局面和行动者，返回效果事件
// 与结算后的回合、方向、摸牌堆与弃牌堆及发生器状态。

import type { Card } from "../cards.js";
import type { RngState } from "../random.js";
import type { MatchEvent, PlayDirection } from "./types.js";
import { drawCards, drawOutcomeEvent, stepFrom } from "./stateOps.js";

/**
 * 功能牌（跳过、反转、+2）的结算：给出落地时的局面和行动者，
 * 返回效果事件和结算后的回合、方向、摸牌堆与弃牌堆及发生器状态。
 * 跳过：下一位失去回合，轮到他的下一位。反转：调换出牌方向（两人对局等同跳过）。
 * +2（没有开启叠加时）：下一位摸两张并失去回合；重洗规则与摸牌相同，
 * 两堆都空时摸不到，但他仍然失去回合。
 * 传入的手牌数组会被就地修改（+2 给下家追加摸到的牌）。
 */
export function resolveActionCard(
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
