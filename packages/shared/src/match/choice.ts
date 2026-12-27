// 等待选择阶段的动作：万能牌/+4 的选颜色（选完结算待落地的牌）、
// 7/0 换牌的选换牌对象（选完交换整手牌，再让那张 7 按数字牌落地）。

import { COLORS, type Color } from "../cards.js";
import { enterDrawResponse, openResponseWindow } from "./land.js";
import { nextState, type MatchResult, type MatchState } from "./state.js";
import { stepFrom } from "./stateOps.js";
import type { MatchEvent } from "./types.js";

/**
 * 万能牌和 +4 落地前的选颜色：更新当前颜色、产生 color_chosen 事件，
 * 然后结算待落地那张牌的效果——万能牌轮到下一位；开局翻出的首张不把回合
 * 交给下一位，仍由起始玩家接着出牌。颜色不在四种颜色里时抛错（调用方传入的动作类型不合法）。
 * 只在等待选颜色的阶段调用（7/0 换牌的选对象见 chooseSwapTarget）。
 */
export function chooseColor(state: MatchState, color: Color): MatchResult {
  const pending = state.pendingChoice;
  if (pending === null || pending.kind !== "color") {
    throw new Error("对局状态不完整");
  }
  if (!COLORS.includes(color)) {
    throw new Error(`未知的颜色：${String(color)}`);
  }
  const playerId = state.players[pending.actorIndex]?.playerId ?? "";
  const events: MatchEvent[] = [{ type: "color_chosen", playerId, color }];
  if ((state.hands[pending.actorIndex] ?? []).length === 1) {
    // 打出的是倒数第二张的万能牌/+4：选完颜色先打开响应窗口，
    // 结算（轮到下一位，或 +4 让下一位进入等待摸牌回应）等窗口关闭后进行。
    // +4 的质疑判定依据（打出那一刻的事实）一起带进窗口。
    return {
      ok: true,
      match: nextState(state, {
        phase: "response_window",
        hands: state.hands.map((hand) => [...hand]),
        drawPile: [...state.drawPile],
        discardPile: [...state.discardPile],
        currentColor: color,
        responseWindow: {
          card: { ...pending.card },
          actorIndex: pending.actorIndex,
          unoCalled: false,
          // 这里的窗口只为 UNO 打开（打出的是倒数第二张，见上面的分支条件）
          unoPending: true,
          drawFour:
            pending.card.kind === "wild_draw_four" &&
            pending.previousColor !== null
              ? {
                  previousColor: pending.previousColor,
                  challengeable: pending.challengeable,
                }
              : null,
          stackDrawCount: pending.stackDrawCount,
          suppressUno: false,
        },
      }),
      events,
    };
  }
  if (pending.card.kind === "wild_draw_four") {
    // +4：选完颜色轮到下一位，并让他进入等待摸牌回应（普通打出的摸 4 张，
    // 叠加的摸 pending.stackDrawCount + 4 张）。
    // 质疑成败的判定依据（出 +4 时的手牌事实）一起带进这个阶段；
    // 没有打出前的颜色说明状态不完整（首张 +4 不会落地，开局就重洗重翻）
    if (pending.previousColor === null) {
      throw new Error("对局状态不完整");
    }
    return enterDrawResponse(
      state,
      state.hands.map((hand) => [...hand]),
      [...state.discardPile],
      pending.actorIndex,
      pending.stackDrawCount + 4,
      {
        actorIndex: pending.actorIndex,
        previousColor: pending.previousColor,
        challengeable: pending.challengeable,
      },
      color,
      events,
    );
  }
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands: state.hands.map((hand) => [...hand]),
      drawPile: [...state.drawPile],
      discardPile: [...state.discardPile],
      currentColor: color,
      currentPlayerIndex: pending.advanceAfterChoice
        ? stepFrom(state.direction, state.players.length, pending.actorIndex)
        : state.currentPlayerIndex,
    }),
    events,
  };
}

/**
 * 选定 7/0 换牌的对象（等待选择阶段、7/0 换牌房规打出 7 之后）：打出者和
 * 选定玩家交换整手牌（打出者拿到对方的整手牌，对方拿到他打出 7 后剩下的牌），
 * 产生 hands_swapped 事件（不含手牌内容）。之后这张 7 才算落地，与普通数字牌
 * 的结算一致：跳牌房规开启时照常打开响应窗口（换牌那次出牌不开有 UNO 要报的窗口，
 * 窗口里没有报/抓 UNO，见 PendingWindow.suppressUno），否则轮到打出者的
 * 下一位。只能选别的玩家：目标不存在或选了自己都拒绝（与抓 UNO 的
 * targetPlayerId 一样回 wrong_phase）；不轮到的玩家在入口被拒为 not_your_turn。
 */
export function chooseSwapTarget(
  state: MatchState,
  targetPlayerId: string,
): MatchResult {
  const pending = state.pendingChoice;
  if (pending === null || pending.kind !== "swap_target") {
    throw new Error("对局状态不完整");
  }
  const targetIndex = state.players.findIndex(
    (player) => player.playerId === targetPlayerId,
  );
  if (targetIndex < 0 || targetIndex === pending.actorIndex) {
    return { ok: false, reason: "wrong_phase" };
  }
  const hands = state.hands.map((hand) => [...hand]);
  const actorHand = hands[pending.actorIndex] ?? [];
  const targetHand = hands[targetIndex] ?? [];
  hands[pending.actorIndex] = targetHand;
  hands[targetIndex] = actorHand;
  const swapEvents: MatchEvent[] = [
    {
      type: "hands_swapped",
      playerId: state.players[pending.actorIndex]?.playerId ?? "",
      targetPlayerId,
    },
  ];
  const card = pending.card;
  if (state.houseRules.jumpIn) {
    // 跳牌窗口照常为这张 7 打开；换牌那次出牌不开有 UNO 要报的窗口
    const opened = openResponseWindow(
      state,
      card,
      hands,
      [...state.discardPile],
      swapEvents,
      {
        card: { ...card },
        actorIndex: pending.actorIndex,
        unoCalled: false,
        drawFour: null,
        stackDrawCount: 0,
        suppressUno: true,
      },
    );
    if (!opened.ok) {
      throw new Error("对局状态不完整");
    }
    return { ok: true, match: opened.match, events: swapEvents };
  }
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
        pending.actorIndex,
      ),
      // 当前颜色已在打出 7 时更新为这张 7 的颜色，交换不动摇它
    }),
    events: swapEvents,
  };
}
