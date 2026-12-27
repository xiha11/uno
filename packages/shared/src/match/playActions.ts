// 出牌与摸牌动作：出一张手里的牌、跳牌、从摸牌堆摸一张、出刚摸到的那张。
// 四条路径都只读传入的对局状态、返回新对局，出牌统一经 removeAndLandCard 落地。

import {
  canPlayCard,
  matchesTopForJump,
  windowOpenToJumpIn,
} from "./cardRules.js";
import { removeAndLandCard } from "./land.js";
import { nextState, type MatchResult, type MatchState } from "./state.js";
import {
  advanceTurn,
  copyHandsAndFindCard,
  reshuffleDiscardIntoDraw,
  topOf,
} from "./stateOps.js";
import type { MatchEvent } from "./types.js";

/** 出一张手里的牌：核对合法性后落地并结算 */
export function playFromHand(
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
export function jumpInPlay(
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

/** 摸一张：摸牌堆空时先重洗弃牌堆（保留顶牌）；两堆都空时摸牌不生效，回合结束 */
export function drawFromPile(state: MatchState, index: number): MatchResult {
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
export function playDrawnCard(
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
