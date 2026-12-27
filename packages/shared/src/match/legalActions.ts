// 查询合法动作：各阶段该玩家此刻可以提交的动作。列出动作与提交动作共用
// 同一套牌面判定（见 cardRules），保证列出来的和提交的不会分叉。

import { COLORS } from "../cards.js";
import { sortHand } from "../hand.js";
import type { MatchAction } from "./types.js";
import {
  canPlayCard,
  canStackCard,
  matchesTopForJump,
  stackBlockedByLastPlusFour,
  windowOpenToJumpIn,
} from "./cardRules.js";
import { stateKey, type Match } from "./state.js";
import { seatIndexOf, topOf } from "./stateOps.js";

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
