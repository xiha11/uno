import type { Card, MatchView } from "@uno/client-core";

// 牌桌操作区的纯函数：我的手牌每张是什么状态、此刻该显示哪些操作。
// 输入只有对局视图和「我是谁」，与连接状态无关——按钮和手牌点击的
// 可用性（未连接时禁用）由组件按连接状态再加一层。

/** 手牌卡面的显示状态：与 CardFace 的 state 取值一致 */
export type HandCardState = "playable" | "dimmed" | "normal";

/**
 * 我的手牌每张的显示状态，按牌 id 索引。
 * 轮到我且在等待出牌阶段：能出的牌 playable（legalActions 里的 play 动作），
 * 其余 dimmed；轮到我且在等待出摸到的牌阶段：刚摸到的那张 playable，其余正常；
 * 其它情况（不轮到我、已结束等）全部正常。
 */
export function handCardStates(
  match: MatchView,
  meId: string,
): Map<string, HandCardState> {
  const states = new Map<string, HandCardState>();
  const myTurn = match.currentPlayerId === meId;
  if (myTurn && match.phase === "awaiting_play") {
    const playable = new Set(
      match.legalActions
        .filter((action) => action.type === "play")
        .map((action) => action.cardId),
    );
    for (const card of match.hand) {
      states.set(card.id, playable.has(card.id) ? "playable" : "dimmed");
    }
    return states;
  }
  const drawnCardId =
    myTurn && match.phase === "awaiting_play_drawn"
      ? match.drawnCard?.id
      : undefined;
  for (const card of match.hand) {
    states.set(card.id, card.id === drawnCardId ? "playable" : "normal");
  }
  return states;
}

/** 此刻我的操作区该显示什么 */
export type MatchControls =
  { kind: "draw" } | { kind: "play_drawn"; drawnCard: Card } | { kind: "none" };

/**
 * 此刻该显示哪些操作：轮到我且等待出牌时显示「摸一张」；
 * 轮到我且等待出摸到的牌时显示「打出这张牌」「保留」；其它情况什么都不显示。
 */
export function matchControls(match: MatchView, meId: string): MatchControls {
  const myTurn = match.currentPlayerId === meId;
  if (myTurn && match.phase === "awaiting_play") {
    return { kind: "draw" };
  }
  if (
    myTurn &&
    match.phase === "awaiting_play_drawn" &&
    match.drawnCard !== undefined
  ) {
    return { kind: "play_drawn", drawnCard: match.drawnCard };
  }
  return { kind: "none" };
}

/**
 * 此刻该不该显示颜色选择弹层：轮到我、等待选择阶段、且合法动作里有
 * choose_color。等待选择阶段之后还会承载别的选择（如 7/0 换牌对象），
 * 所以不能只看阶段，要看合法动作里有没有这一项。
 */
export function shouldChooseColor(match: MatchView, meId: string): boolean {
  return (
    match.currentPlayerId === meId &&
    match.phase === "awaiting_choice" &&
    match.legalActions.some((action) => action.type === "choose_color")
  );
}

/** 此刻「摸 N 张」按钮的信息；不该显示时是 none */
export type AcceptDrawControl =
  | { kind: "accept_draw"; count: number }
  | {
      kind: "none";
    };

/**
 * 此刻该不该显示「摸 N 张」按钮：轮到我、等待摸牌回应阶段、合法动作里有
 * accept_draw、且视图带待摸信息；N 取待摸张数（质疑按钮是之后的任务，
 * 出现时合法动作里会多 challenge，不影响这里的判断）。
 */
export function acceptDrawControl(
  match: MatchView,
  meId: string,
): AcceptDrawControl {
  const allowed =
    match.currentPlayerId === meId &&
    match.phase === "awaiting_draw_response" &&
    match.legalActions.some((action) => action.type === "accept_draw");
  if (allowed && match.pendingDraw !== undefined) {
    return { kind: "accept_draw", count: match.pendingDraw.count };
  }
  return { kind: "none" };
}

/** 此刻「质疑」按钮的信息；不该显示时是 none */
export type ChallengeControl = { kind: "challenge" } | { kind: "none" };

/**
 * 此刻该不该显示「质疑」按钮：轮到我、等待摸牌回应阶段、合法动作里有
 * challenge、且这次摸牌确实可质疑（pendingDraw.canChallenge 只有被 +4
 * 指到的玩家本人是 true）。质疑只能是这个阶段的第一个动作；canChallenge
 * 为 false 时（+2 造成的摸牌回应）不显示。
 */
export function challengeControl(
  match: MatchView,
  meId: string,
): ChallengeControl {
  const allowed =
    match.currentPlayerId === meId &&
    match.phase === "awaiting_draw_response" &&
    match.legalActions.some((action) => action.type === "challenge") &&
    match.pendingDraw?.canChallenge === true;
  return allowed ? { kind: "challenge" } : { kind: "none" };
}
