import { playableCardIds, type Card, type MatchView } from "@uno/client-core";

// 牌桌操作区的纯函数：我的手牌每张是什么状态、此刻该显示哪些操作。
// 输入是对局视图、「我是谁」和连接状态——对局视图里没有连接信息，而快照在
// 断线期间会过期（服务器可能已把回合交给托管 AI），所以催我出牌的显示
// （手牌高亮、回合标记、窗口提示）都带 connected：不是「已连接」时一律不催，
// 让位给房间页顶部的连接状态提示；按钮点击的可用性（未连接时禁用）由组件再加一层。
// 「哪些牌可以出」的计算在 client-core（playableCardIds），这里只做显示状态。

/** 手牌卡面的显示状态：与 CardFace 的 state 取值一致 */
export type HandCardState = "playable" | "dimmed" | "normal";

/**
 * 我的手牌每张的显示状态，按牌 id 索引。
 * 轮到我且在等待出牌阶段：能出的牌 playable（legalActions 里的 play 动作），
 * 其余 dimmed；轮到我且在等待出摸到的牌阶段：刚摸到的那张 playable，其余正常；
 * 轮到我且在等待摸牌回应、叠加房规开启（options.stacking）：能接的牌
 * playable（legalActions 里的 stack 动作），其余 dimmed；
 * 响应窗口且能跳牌（窗口可跳、legalActions 里有 play 动作）：能跳的牌
 * playable，其余 dimmed；其它情况（窗口里不能跳、不轮到我、叠加房规关闭、
 * 已结束等）全部正常。
 * 连接状态不是「已连接」（options.connected 为 false）时一律不高亮：
 * 本来会 playable 的牌按所在阶段的不可出样式显示（变暗或正常）——断线期间
 * 快照可能已过期，不能看起来像还能出牌。
 */
export function handCardStates(
  match: MatchView,
  meId: string,
  options?: { stacking?: boolean; connected?: boolean },
): Map<string, HandCardState> {
  const states = new Map<string, HandCardState>();
  // 本来会 playable 的牌此刻显示成什么：未连接时按不可出的样式显示
  const playableState: HandCardState =
    options?.connected === false ? "dimmed" : "playable";
  // 响应窗口（issue #16 跳牌）：规则引擎保证窗口里给我的 legalActions 只含
  // 我能跳的牌的 play（和抓 UNO），能跳就高亮这些牌、其余变暗；不能跳
  // （窗口不可跳或没有 play 动作）时手牌维持原样，不打扰等待
  if (match.phase === "response_window") {
    const playable = playableCardIds(match);
    const canJump = match.responseWindow?.jumpIn === true && playable.size > 0;
    for (const card of match.hand) {
      states.set(
        card.id,
        canJump && playable.has(card.id)
          ? playableState
          : canJump
            ? "dimmed"
            : "normal",
      );
    }
    return states;
  }
  const myTurn = match.currentPlayerId === meId;
  if (myTurn && match.phase === "awaiting_play") {
    const playable = playableCardIds(match);
    for (const card of match.hand) {
      states.set(card.id, playable.has(card.id) ? playableState : "dimmed");
    }
    return states;
  }
  // 叠加（issue #14）：轮到我、等待摸牌回应、叠加房规开启时，legalActions 里
  // 带 stack 的牌（能接的 +2/+4，能不能接由规则引擎判定）按可出的牌高亮，
  // 其余变暗（与等待出牌阶段的样式一致）；房规关闭时整个阶段维持原样，
  // 不出任何叠加相关的界面。点击走 roomClient.stack（见 MatchTable）
  if (
    options?.stacking === true &&
    myTurn &&
    match.phase === "awaiting_draw_response" &&
    match.pendingDraw !== undefined
  ) {
    const stackable = playableCardIds(match);
    for (const card of match.hand) {
      states.set(card.id, stackable.has(card.id) ? playableState : "dimmed");
    }
    return states;
  }
  const drawnCardId =
    myTurn && match.phase === "awaiting_play_drawn"
      ? match.drawnCard?.id
      : undefined;
  // 等待出摸到的牌阶段没有「变暗」样式：未连接时刚摸到的那张按普通样式显示
  const drawnState: HandCardState =
    options?.connected === false ? "normal" : "playable";
  for (const card of match.hand) {
    states.set(card.id, card.id === drawnCardId ? drawnState : "normal");
  }
  return states;
}

/** 此刻我的操作区该显示什么 */
export type MatchControls =
  { kind: "draw" } | { kind: "play_drawn"; drawnCard: Card } | { kind: "none" };

/**
 * 此刻该显示哪些操作：轮到我且等待出牌时返回 draw（摸牌堆可点，CenterTable
 * 提示「点击摸牌」）；轮到我且等待出摸到的牌时显示「打出这张牌」「保留」；
 * 其它情况什么都不显示。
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
 * accept_draw、且视图带待摸信息；N 取待摸张数（质疑按钮见 challengeControl，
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

/**
 * 「质疑」按钮旁的说明（规格用户故事 52，前端修复五）：被 +4 指到的玩家
 * 要先想清楚——质疑只能是这个阶段的第一个动作（点质疑就不能先接受摸牌，
 * 接受之后就不能再质疑）。跟着按钮走：能质疑时显示，其余情况不显示。
 */
export function challengeHint(
  match: MatchView,
  meId: string,
): string | undefined {
  return challengeControl(match, meId).kind === "challenge"
    ? "质疑只能作为你的第一个动作"
    : undefined;
}

/**
 * 当前玩家座位块上的回合标记；不显示时是 undefined。
 * 当前玩家是这个座位：轮到我是「轮到你出牌」（催促文案），轮到别人是「出牌中」。
 * 连接状态不是「已连接」（connected 为 false）时不显示——断线期间快照可能
 * 已过期（服务器可能已把回合交给托管 AI），催促文案让位给房间页顶部的
 * 连接状态提示；回合计时同样不显示（见 MatchTable）。
 */
export function turnBadge(
  match: MatchView,
  seatPlayerId: string,
  options: { meId: string; connected: boolean },
): string | undefined {
  if (!options.connected || match.currentPlayerId !== seatPlayerId) {
    return undefined;
  }
  return seatPlayerId === options.meId ? "轮到你出牌" : "出牌中";
}

/**
 * 响应窗口期间操作区的等待提示；不该显示时是 undefined。
 * 只在可跳的窗口（responseWindow.jumpIn 为 true）里显示——跳牌房规关闭时
 * 界面没有任何变化（有 UNO 要报的响应窗口的报/抓 UNO 按钮由
 * callUnoControl 与 catchUnoControl 单独给出）。
 * 三种文案：我能跳（legalActions 里有 play 动作）；我不能跳、也不是这次
 * 窗口的出牌者（不提有几名真人可以跳——两人对局里说法也成立）；我是这次
 * 窗口的出牌者（「UNO!」按钮由 callUnoControl 单独给出，已经可用时不再
 * 预告「随后可用」，前端修复五）。
 * 连接状态不是「已连接」（connected 为 false）时不显示：「可以跳牌！点
 * 高亮的牌抢先打出」同样属于催促文案，且此时手牌不再高亮。
 */
export function responseWindowHint(
  match: MatchView,
  meId: string,
  connected = true,
): string | undefined {
  if (!connected) {
    return undefined;
  }
  if (match.phase !== "response_window") {
    return undefined;
  }
  const window = match.responseWindow;
  if (window === undefined || !window.jumpIn) {
    return undefined;
  }
  if (window.playerId === meId) {
    return "等待其他玩家回应…";
  }
  const canJump = match.legalActions.some((action) => action.type === "play");
  return canJump ? "可以跳牌！点高亮的牌抢先打出" : "等待响应窗口结束…";
}

/** 此刻「UNO!」按钮的信息；不该显示时是 none */
export type CallUnoControl = { kind: "call_uno" } | { kind: "none" };

/**
 * 此刻该不该显示「UNO!」按钮（issue #13 报 UNO）：我是这次窗口的出牌者、
 * 这是有 UNO 要报的响应窗口（unoPending，打出的是倒数第二张；7/0 换牌后的
 * 窗口不算）、还没报过 UNO。三者都看 responseWindow，与窗口可不可跳无关；
 * 报过之后按钮消失。发 callUno（动作被拒走错误通道，按钮按视图消失）。
 */
export function callUnoControl(match: MatchView, meId: string): CallUnoControl {
  const window = match.responseWindow;
  const allowed =
    window !== undefined &&
    window.playerId === meId &&
    window.unoPending &&
    !window.unoCalled;
  return allowed ? { kind: "call_uno" } : { kind: "none" };
}

/** 此刻「抓 UNO」按钮的信息；不该显示时是 none */
export type CatchUnoControl =
  { kind: "catch_uno"; targetPlayerId: string } | { kind: "none" };

/**
 * 此刻该不该显示「抓 UNO」按钮（issue #13 抓 UNO）：窗口出牌者不是我、
 * 这是有 UNO 要报的响应窗口（unoPending）、他还没报 UNO。targetPlayerId 是
 * 窗口出牌者，点击发 catchUno；他报过之后按钮消失。与跳牌手牌高亮互不排斥：
 * 可跳的响应窗口里两样同时可用。
 */
export function catchUnoControl(
  match: MatchView,
  meId: string,
): CatchUnoControl {
  const window = match.responseWindow;
  const allowed =
    window !== undefined &&
    window.playerId !== meId &&
    window.unoPending &&
    !window.unoCalled;
  return allowed
    ? { kind: "catch_uno", targetPlayerId: window.playerId }
    : { kind: "none" };
}

/** 换牌对象弹层里的一个候选：其它玩家与其手牌张数 */
export interface SwapTargetChoice {
  playerId: string;
  handCount: number;
}

/** 此刻换牌对象弹层的信息；不该显示时是 none */
export type SwapTargetControl =
  { kind: "swap_target"; choices: SwapTargetChoice[] } | { kind: "none" };

/**
 * 此刻该不该显示换牌对象弹层（issue #15 7/0 换牌）：轮到我、等待选择阶段、
 * 且这次选的是换牌对象（pendingChoice.kind 为 swap_target）。候选是其它
 * 每个玩家（排除自己），按座位顺序排，带手牌张数；点击发 chooseSwapTarget。
 * 选颜色（kind 为 color）由 shouldChooseColor 走选色弹层，两者互斥。
 */
export function swapTargetControl(
  match: MatchView,
  meId: string,
): SwapTargetControl {
  const choosing =
    match.currentPlayerId === meId &&
    match.phase === "awaiting_choice" &&
    match.pendingChoice?.kind === "swap_target";
  if (!choosing) {
    return { kind: "none" };
  }
  const choices = match.players
    .filter((seat) => seat.playerId !== meId)
    .map((seat) => ({ playerId: seat.playerId, handCount: seat.handCount }));
  return { kind: "swap_target", choices };
}

/**
 * 叠加接不上时的原因提示；不该显示时是 undefined（issue #14）。
 * 轮到我、等待摸牌回应、叠加房规开启，顶牌是 +4、手里有 +2、没有 +4 时
 * 提示「+2 不能叠在 +4 上」——解释为什么手里的 +2 没有按可叠的牌高亮；
 * 手里根本没有能叠的牌（没有 +2 也没有 +4）时不提示原因。
 * 手牌高亮始终严格跟 legalActions 走（handCardStates），这里只补一句说明。
 */
export function stackBlockedHint(
  match: MatchView,
  meId: string,
  stacking: boolean,
): string | undefined {
  if (!stacking) {
    return undefined;
  }
  if (
    match.currentPlayerId !== meId ||
    match.phase !== "awaiting_draw_response" ||
    match.pendingDraw === undefined ||
    match.discardTop.kind !== "wild_draw_four"
  ) {
    return undefined;
  }
  const hasDrawTwo = match.hand.some((card) => card.kind === "draw_two");
  const hasWildDrawFour = match.hand.some(
    (card) => card.kind === "wild_draw_four",
  );
  if (!hasDrawTwo || hasWildDrawFour) {
    return undefined;
  }
  return "+2 不能叠在 +4 上";
}
