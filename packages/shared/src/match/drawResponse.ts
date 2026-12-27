// 等待摸牌回应阶段的动作：叠加出牌（把累计张数转给下一位）、质疑 +4、
// 接受摸牌。质疑与接受都按累计张数摸牌；+4 是出牌者的最后一张时出牌者获胜。

import { canStackCard, stackBlockedByLastPlusFour } from "./cardRules.js";
import { removeAndLandCard } from "./land.js";
import { nextState, type MatchResult, type MatchState } from "./state.js";
import {
  advanceTurn,
  copyHandsAndFindCard,
  drawCards,
  drawOutcomeEvent,
  rankingsOf,
  takeTop,
} from "./stateOps.js";
import type { MatchEvent, MatchOutcome } from "./types.js";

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
export function stackCard(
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
 * 质疑（等待摸牌回应阶段）：只对由 +4 造成的等待摸牌回应有效，而且必须还在
 * 这个阶段里（「接受摸牌」之后阶段已过，质疑自然不合法）。判定依据是出 +4 的
 * 那一刻出牌者手里有没有「出牌前的当前颜色」的牌——存在对局状态里，视图看不到。
 * 质疑成功：那张 +4 从弃牌堆顶回到出牌者手牌，出牌者再摸 4 张（重洗规则与摸牌
 * 一致），当前颜色恢复为出 +4 之前的颜色，质疑者照常行动（轮到他不变）。
 * 质疑失败：质疑者摸「累计张数 + 2」张并失去回合；+4 留在弃牌堆顶、当前颜色
 * 不变。+4 是出牌者的最后一张时他出牌前手里没有别的牌，质疑必然失败（见
 * landCard 的判定）：质疑者摸 6 张并跳过回合，出牌者获胜，对局结束。
 */
export function challengeDrawFour(state: MatchState): MatchResult {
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
 * 接受摸牌（等待摸牌回应阶段）：摸掉该摸的张数（摸牌堆空先重洗弃牌堆并保留顶牌，
 * 与摸牌动作一致；摸不到也照样失去回合），产生 drew 事件（一张没摸到是 no_draw），
 * 失去回合并轮到他的下一位。+4 是出牌者的最后一张时，摸完后出牌者手牌仍为 0，
 * 对局结束、他是获胜者。
 */
export function acceptDraw(state: MatchState): MatchResult {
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
