// 对局的只读视图与开局事件：按玩家过滤的视图（hand 和 players 都是新建的
// 数组，调用方改视图不影响对局状态）、开局事件查询，以及「超时自动选」和
// AI 用的自动选颜色、自动选换牌对象。

import { COLORS, type Color } from "../cards.js";
import { sortHand } from "../hand.js";
import type { MatchEvent, MatchView } from "./types.js";
import { isWildCard, windowOpenToJumpIn } from "./cardRules.js";
import { getLegalActions } from "./legalActions.js";
import { RECENT_DISCARDS_MAX, stateKey, type Match } from "./state.js";
import { copyEvent, seatIndexOf, topOf } from "./stateOps.js";

/**
 * 按玩家过滤的只读视图：hand 和 players 都是新建的数组，牌也是副本，
 * 调用方改视图不会影响对局状态；playerId 不在座位列表里时抛错。
 * drawnCard 只在「等待出摸到的牌」阶段且轮到收视图的玩家本人时存在；
 * result 只在「已结束」阶段存在。
 */
export function getView(match: Match, playerId: string): MatchView {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  const currentPlayer = state.players[state.currentPlayerIndex];
  const discardTop = topOf(state.discardPile);
  if (currentPlayer === undefined) {
    throw new Error("对局状态不完整");
  }
  const view: MatchView = {
    phase: state.phase,
    currentPlayerId: currentPlayer.playerId,
    direction: state.direction,
    currentColor: state.currentColor,
    discardTop: { ...discardTop },
    recentDiscards: state.discardPile
      .slice(-RECENT_DISCARDS_MAX)
      .map((card) => ({ ...card })),
    drawPileCount: state.drawPile.length,
    hand: sortHand(state.hands[index] ?? []).map((card) => ({ ...card })),
    players: state.players.map((player, seat) => ({
      playerId: player.playerId,
      isAi: player.isAi,
      handCount: (state.hands[seat] ?? []).length,
    })),
    legalActions: getLegalActions(match, playerId),
  };
  if (
    state.phase === "awaiting_play_drawn" &&
    index === state.currentPlayerIndex &&
    state.drawnCard !== null
  ) {
    view.drawnCard = { ...state.drawnCard };
  }
  if (state.phase === "awaiting_draw_response") {
    // 所有玩家都能看到被指到的玩家要摸几张；只有本人能质疑（这次摸牌由 +4 造成时）
    view.pendingDraw = {
      count: state.pendingDrawCount,
      canChallenge:
        index === state.currentPlayerIndex && state.pendingDrawFour !== null,
    };
  }
  if (state.phase === "response_window" && state.responseWindow !== null) {
    // 所有玩家都能看到打出者、报 UNO 与否、能不能跳牌和是不是有 UNO 要报的窗口；不含任何牌的内容
    view.responseWindow = {
      playerId: state.players[state.responseWindow.actorIndex]?.playerId ?? "",
      unoCalled: state.responseWindow.unoCalled,
      jumpIn: windowOpenToJumpIn(state, state.responseWindow),
      unoPending: state.responseWindow.unoPending,
    };
  }
  if (state.phase === "awaiting_choice" && state.pendingChoice !== null) {
    // 所有玩家都能看到轮到谁（currentPlayerId）和他在选什么；不含任何牌的内容
    view.pendingChoice = { kind: state.pendingChoice.kind };
  }
  if (state.phase === "finished" && state.result !== null) {
    view.result = {
      winnerId: state.result.winnerId,
      rankings: state.result.rankings.map((ranking) => ({ ...ranking })),
    };
  }
  return view;
}

/**
 * 创建对局时发生的事件：match_started 在前（翻出的首张和抽到的出牌方向），
 * 其后是首张功能牌作用在起始玩家身上产生的事件（如有）。顺序固定，
 * 界面靠它显示「首张是什么、谁先行动、首张造成了什么效果」。
 * 返回的是副本，改动返回值不影响对局状态。
 */
export function getOpeningEvents(match: Match): MatchEvent[] {
  return match[stateKey].openingEvents.map(copyEvent);
}

/**
 * 自动选颜色：选该玩家手里数量最多的颜色；平局时按红、黄、绿、蓝的固定顺序
 * 取先者；手里没有带颜色的牌（只有万能牌/+4 或没有手牌）时取红色。
 * 结果只取决于对局状态（该玩家的手牌），是「超时自动选色」和 AI 选色的依据；
 * playerId 不在座位列表里时抛错（与 getView 同样的做法）。
 */
export function pickAutoColor(match: Match, playerId: string): Color {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  const counts = new Map<Color, number>(COLORS.map((color) => [color, 0]));
  for (const card of state.hands[index] ?? []) {
    if (!isWildCard(card)) {
      counts.set(card.color, (counts.get(card.color) ?? 0) + 1);
    }
  }
  let best: Color = "red";
  let bestCount = -1;
  for (const color of COLORS) {
    const count = counts.get(color) ?? 0;
    if (count > bestCount) {
      bestCount = count;
      best = color;
    }
  }
  return best;
}

/**
 * 自动选 7/0 换牌的对象（7/0 换牌房规）：选手牌最少的其他玩家；并列时按座位
 * 列表的顺序取先者。结果只取决于对局状态（各玩家的手牌数），是「选对象超时
 * 自动选」和 AI 打出 7 时选对象的依据；只读对局状态，不修改对局。
 * playerId 不在座位列表里时抛错（与 getView 同样的做法）；座位至少两名玩家，
 * 所以总能选出一个其他玩家。
 */
export function pickAutoSwapTarget(match: Match, playerId: string): string {
  const state = match[stateKey];
  const index = seatIndexOf(state, playerId);
  let bestIndex = -1;
  let bestCount = Number.POSITIVE_INFINITY;
  for (let seat = 0; seat < state.players.length; seat += 1) {
    if (seat === index) {
      continue;
    }
    const count = (state.hands[seat] ?? []).length;
    if (count < bestCount) {
      bestCount = count;
      bestIndex = seat;
    }
  }
  return state.players[bestIndex]?.playerId ?? "";
}
