// 动作分发器：按阶段与轮次核对动作的入口条件，再交给各动作实现。

import { chooseColor, chooseSwapTarget } from "./choice.js";
import { acceptDraw, challengeDrawFour, stackCard } from "./drawResponse.js";
import {
  drawFromPile,
  jumpInPlay,
  playDrawnCard,
  playFromHand,
} from "./playActions.js";
import { callUno, catchUno } from "./responseWindow.js";
import { nextState, stateKey, type Match, type MatchResult } from "./state.js";
import { advanceTurn, seatIndexOf } from "./stateOps.js";
import type { MatchAction } from "./types.js";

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
