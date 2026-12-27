// 响应窗口的到期与关闭：报 UNO、抓 UNO、窗口到期，以及窗口关闭后结算窗口里
// 那张牌的效果（与牌落地不开窗口时的结算一致）。窗口的计时由调用方（服务器）
// 负责，到期时调用 expireResponseWindow；窗口开着时可否跳牌的判定见
// cardRules（windowOpenToJumpIn），跳牌动作实现在 playActions（jumpInPlay），
// 合法动作的列举见 legalActions。

import { isActionCard, windowOpenToJumpIn } from "./cardRules.js";
import { resolveActionCard } from "./effects.js";
import { enterDrawResponse } from "./land.js";
import {
  nextState,
  stateKey,
  type Match,
  type MatchResult,
  type MatchState,
} from "./state.js";
import { drawCards, drawOutcomeEvent, stepFrom } from "./stateOps.js";
import type { MatchEvent } from "./types.js";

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
export function callUno(state: MatchState, index: number): MatchResult {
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
export function settleWindowEffect(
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
    return enterDrawResponse(
      state,
      hands,
      [...state.discardPile],
      window.actorIndex,
      window.stackDrawCount + 4,
      {
        actorIndex: window.actorIndex,
        previousColor: window.drawFour.previousColor,
        challengeable: window.drawFour.challengeable,
      },
      state.currentColor,
      priorEvents,
    );
  }
  if (card.kind === "draw_two" && state.houseRules.stacking) {
    return enterDrawResponse(
      state,
      hands,
      [...state.discardPile],
      window.actorIndex,
      window.stackDrawCount + 2,
      null,
      state.currentColor,
      priorEvents,
    );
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
export function catchUno(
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
