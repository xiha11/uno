// 对局：由「随机种子、房规、座位列表」创建的确定性纯函数规则引擎。
// 本文件实现动作的提交与处理（出牌、摸牌、叠加、跳牌、质疑与接受摸牌、
// 选颜色与换牌）；牌的落地与响应窗口的打开、关闭、结算在 match/ 目录的
// land.ts 和 responseWindow.ts。所有随机数都从 Match 里保存的发生器状态取，
// 取完连同新状态一起返回，不引用任何模块级可变量。

import { COLORS, type Color } from "./cards.js";
import {
  canPlayCard,
  canStackCard,
  matchesTopForJump,
  stackBlockedByLastPlusFour,
  windowOpenToJumpIn,
} from "./match/cardRules.js";
import {
  enterDrawResponse,
  openResponseWindow,
  removeAndLandCard,
} from "./match/land.js";
import { callUno, catchUno } from "./match/responseWindow.js";
import {
  nextState,
  stateKey,
  type Match,
  type MatchResult,
  type MatchState,
} from "./match/state.js";
import {
  advanceTurn,
  copyHandsAndFindCard,
  drawCards,
  drawOutcomeEvent,
  rankingsOf,
  reshuffleDiscardIntoDraw,
  seatIndexOf,
  stepFrom,
  takeTop,
  topOf,
} from "./match/stateOps.js";
import type { MatchAction, MatchEvent, MatchOutcome } from "./match/types.js";

export type {
  IllegalActionReason,
  MatchAction,
  MatchEvent,
  MatchOutcome,
  MatchPhase,
  MatchRanking,
  MatchSeat,
  MatchView,
  PendingChoice,
  PendingDraw,
  PlayDirection,
  ResponseWindow,
} from "./match/types.js";
export type { Match, MatchResult } from "./match/state.js";
export { MAX_PLAYERS } from "./match/state.js";
export { createMatch } from "./match/create.js";
export { getLegalActions } from "./match/legalActions.js";
export {
  getOpeningEvents,
  getView,
  pickAutoColor,
  pickAutoSwapTarget,
} from "./match/view.js";

export { expireResponseWindow } from "./match/responseWindow.js";

/** 出一张手里的牌：核对合法性后落地并结算 */
function playFromHand(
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
 * 叠加（等待摸牌回应阶段、开启叠加房规时）：出一张 +2 或 +4 把累计张数转给
 * 下一位。顶牌是 +2 时 +2 和 +4 都能接；顶牌是 +4 时只有 +4 能接（配对见
 * canStackCard）；万能牌不能用来叠加；叠加不要求颜色相同。上一张 +4 是
 * 出牌者的最后一张时不能叠加（illegal_card）：等待摸牌回应只有质疑和接受
 * 摸牌，出牌者要么被质疑收回、要么获胜。叠加的 +2 落地后累计 +2、轮到
 * 下一位、仍在等待摸牌回应；叠加的 +4 先进入等待选择，选完颜色后累计 +4、
 * 下一位进入等待摸牌回应并可以质疑这张 +4（判定依据与普通打出的 +4 相同）。
 * 房规关闭时这个动作不合法（wrong_phase），与没有这个动作一样。
 */
function stackCard(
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
function jumpInPlay(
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
function challengeDrawFour(state: MatchState): MatchResult {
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
 * 万能牌和 +4 落地前的选颜色：更新当前颜色、产生 color_chosen 事件，
 * 然后结算待落地那张牌的效果——万能牌轮到下一位；开局翻出的首张不把回合
 * 交给下一位，仍由起始玩家接着出牌。颜色不在四种颜色里时抛错（调用方传入的动作类型不合法）。
 * 只在等待选颜色的阶段调用（7/0 换牌的选对象见 chooseSwapTarget）。
 */
function chooseColor(state: MatchState, color: Color): MatchResult {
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
function chooseSwapTarget(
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

/**
 * 接受摸牌（等待摸牌回应阶段）：摸掉该摸的张数（摸牌堆空先重洗弃牌堆并保留顶牌，
 * 与摸牌动作一致；摸不到也照样失去回合），产生 drew 事件（一张没摸到是 no_draw），
 * 失去回合并轮到他的下一位。+4 是出牌者的最后一张时，摸完后出牌者手牌仍为 0，
 * 对局结束、他是获胜者。
 */
function acceptDraw(state: MatchState): MatchResult {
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

/** 摸一张：摸牌堆空时先重洗弃牌堆（保留顶牌）；两堆都空时摸牌不生效，回合结束 */
function drawFromPile(state: MatchState, index: number): MatchResult {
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
function playDrawnCard(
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
