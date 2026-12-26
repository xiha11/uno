import {
  COLORS,
  type Card,
  type Color,
  type MatchAction,
  type MatchView,
} from "@uno/shared";
import type { RandomSource } from "./random.js";

// AI 贪心策略（issue #12）：AI 座位和被托管的断线真人共用同一套决策。
// 纯函数：只依赖 getView 给出的视图（自己的手牌和公开信息），随机数由调用方注入；
// 返回的动作一定在视图的 legalActions 里，没有需要做的事就返回 null。
// 各条规则和并列取舍的说明见 notes/handoff.md「#12 AI 贪心策略」。

/** 质疑的分母：没有能叠加的牌且可以质疑时，用注入的随机源以 1/3 的概率质疑 */
const CHALLENGE_ONE_IN = 3;

/** 万能牌和 +4 没有颜色；做成类型守卫，排除后剩下的牌都带颜色 */
function isWildCard(
  card: Card,
): card is { id: string; kind: "wild" | "wild_draw_four" } {
  return card.kind === "wild" || card.kind === "wild_draw_four";
}

/** 手里每种颜色的张数；万能牌和 +4 不算颜色（与 shared 的 pickAutoColor 同一口径） */
function colorCounts(hand: ReadonlyArray<Card>): Map<Color, number> {
  const counts = new Map<Color, number>(COLORS.map((color) => [color, 0]));
  for (const card of hand) {
    if (!isWildCard(card)) {
      counts.set(card.color, (counts.get(card.color) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * 手里最多的颜色：平局按红黄绿蓝取先者，没有有色牌时取红。
 * 与 shared 的 pickAutoColor 是同一规则；这里只依据视图里的手牌计算，
 * 让策略保持「只看得见自己的手牌和公开信息」。
 */
function pickMostColor(hand: ReadonlyArray<Card>): Color {
  const counts = colorCounts(hand);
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

/** 手里是否还有当前颜色的牌（出 +4 的门槛：有就绝不出 +4，这样它经得起质疑） */
function hasCurrentColorCard(view: MatchView): boolean {
  const color = view.currentColor;
  return (
    color !== null &&
    view.hand.some((card) => !isWildCard(card) && card.color === color)
  );
}

/** 等待出牌：有色的可出牌优先（按手里张数最多的颜色），万能牌留后，出不了就摸 */
function choosePlayAction(view: MatchView): MatchAction {
  const cardsById = new Map(view.hand.map((card) => [card.id, card]));
  const playable = view.legalActions.flatMap((action) => {
    if (action.type !== "play") {
      return [];
    }
    const card = cardsById.get(action.cardId);
    return card !== undefined ? [card] : [];
  });
  const colored = playable.filter((card) => !isWildCard(card));
  if (colored.length > 0) {
    // 出手里张数最多颜色的那张；并列按红黄绿蓝，同色内取 sortHand 序第一张
    //（colored 已按 legalActions 的固定顺序排列，严格大于保证先者胜出）
    const counts = colorCounts(view.hand);
    let bestCard = colored[0];
    let bestCount = -1;
    for (const card of colored) {
      const count = counts.get(card.color) ?? 0;
      if (count > bestCount) {
        bestCount = count;
        bestCard = card;
      }
    }
    if (bestCard === undefined) {
      // colored 非空时到不了这里：兜底摸牌
      return { type: "draw" };
    }
    return { type: "play", cardId: bestCard.id };
  }
  // 没有有颜色的可出牌：+4 只有手里没有当前颜色的牌时才出（比万能牌优先），
  // 否则出普通万能牌，再不行摸一张
  const four = playable.find((card) => card.kind === "wild_draw_four");
  if (four !== undefined && !hasCurrentColorCard(view)) {
    return { type: "play", cardId: four.id };
  }
  const wild = playable.find((card) => card.kind === "wild");
  if (wild !== undefined) {
    return { type: "play", cardId: wild.id };
  }
  return { type: "draw" };
}

/**
 * 等待出摸到的牌：摸到的牌按出牌的同一套取舍处理——只有摸到 +4 且手里
 * 还有当前颜色的牌时才保留，其余（有色牌、万能牌、允许的 +4）都打出。
 */
function chooseDrawnAction(view: MatchView): MatchAction {
  const playDrawn = view.legalActions.find(
    (action) => action.type === "play_drawn",
  );
  if (playDrawn?.type !== "play_drawn") {
    return { type: "keep_drawn" };
  }
  if (
    hasCurrentColorCard(view) &&
    view.hand.some(
      (card) => card.id === playDrawn.cardId && card.kind === "wild_draw_four",
    )
  ) {
    return { type: "keep_drawn" };
  }
  return playDrawn;
}

/** 等待选择：选颜色按手里最多的颜色；7/0 换牌选手牌最少的其他玩家 */
function chooseChoiceAction(view: MatchView): MatchAction | null {
  if (view.pendingChoice?.kind === "swap_target") {
    // 与 shared 的 pickAutoSwapTarget 同一规则：手牌最少，并列取座位靠前
    //（legalActions 已按座位顺序排列，严格小于保证先者胜出）
    const handCounts = new Map(
      view.players.map((player) => [player.playerId, player.handCount]),
    );
    let best: MatchAction | undefined;
    let bestCount = Number.POSITIVE_INFINITY;
    for (const action of view.legalActions) {
      if (action.type !== "choose_swap_target") {
        continue;
      }
      const count = handCounts.get(action.targetPlayerId);
      if (count !== undefined && count < bestCount) {
        bestCount = count;
        best = action;
      }
    }
    return best ?? null;
  }
  return { type: "choose_color", color: pickMostColor(view.hand) };
}

/**
 * 等待摸牌回应：规格「叠加：有能叠加的牌就叠加。质疑：以 1/3 的概率质疑」——
 * 先叠加（取 legalActions 里的第一张，即 sortHand 序最前的，不消耗随机数）；
 * 没有能叠加的牌且可以质疑时，才用注入的随机源掷 1/3 概率决定质疑；
 * 不质疑就接受摸牌（与规格超时表的默认动作一致）。
 */
function chooseDrawResponseAction(
  view: MatchView,
  random: RandomSource,
): MatchAction {
  const stack = view.legalActions.find((action) => action.type === "stack");
  if (stack !== undefined) {
    return stack;
  }
  const canChallenge =
    view.pendingDraw?.canChallenge === true &&
    view.legalActions.some((action) => action.type === "challenge");
  if (canChallenge && random.nextInt(CHALLENGE_ONE_IN) === 0) {
    return { type: "challenge" };
  }
  return { type: "accept_draw" };
}

/**
 * 响应窗口：窗口的出牌者报 UNO（报过或换牌窗口没有可报的，返回 null）；
 * 其他玩家能跳就跳，其次抓还没报 UNO 的打出者（已报过时抓必失败，不抓），
 * 都不行就返回 null。报、抓、跳的时机（立刻、第 2 秒、0.6-1.6 秒）由
 * 之后的时机任务在调度层处理，这里只决定「做什么」。
 */
function chooseWindowAction(view: MatchView): MatchAction | null {
  if (view.legalActions.some((action) => action.type === "call_uno")) {
    return { type: "call_uno" };
  }
  const jump = view.legalActions.find((action) => action.type === "play");
  if (jump !== undefined) {
    return jump;
  }
  const canCatch =
    view.responseWindow?.unoCalled === false &&
    view.legalActions.some((action) => action.type === "catch_uno");
  if (canCatch) {
    const catchUno = view.legalActions.find(
      (action) => action.type === "catch_uno",
    );
    if (catchUno?.type === "catch_uno") {
      return { type: "catch_uno", targetPlayerId: catchUno.targetPlayerId };
    }
  }
  return null;
}

/** AI 贪心策略：给定这个 AI 能看到的视图和注入的随机源，返回它要提交的动作 */
export function chooseAiAction(
  view: MatchView,
  random: RandomSource,
): MatchAction | null {
  switch (view.phase) {
    case "awaiting_play":
      return choosePlayAction(view);
    case "awaiting_play_drawn":
      return chooseDrawnAction(view);
    case "awaiting_choice":
      return chooseChoiceAction(view);
    case "awaiting_draw_response":
      return chooseDrawResponseAction(view, random);
    case "response_window":
      return chooseWindowAction(view);
    case "finished":
      return null;
  }
}
