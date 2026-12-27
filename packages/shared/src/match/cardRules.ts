// 牌面判定：万能牌与功能牌的判别、出牌与跳牌的配对、跳牌窗口、+4 质疑依据、
// 叠加配对与「最后一张 +4 不能叠加」。getLegalActions 与 submitAction 共用
// 这些判定，保证列出来的动作和提交的动作不会分叉。

import type { Card, Color } from "../cards.js";
import type { MatchState, PendingWindow } from "./state.js";

/** 万能牌或 +4：无色牌，落地后先等打出者选颜色（类型谓词：收窄后的牌带 color 字段可判别） */
export function isWildCard(
  card: Card,
): card is Card & { kind: "wild" | "wild_draw_four" } {
  return card.kind === "wild" || card.kind === "wild_draw_four";
}

/** 功能牌（跳过、反转、+2）：带颜色，落地即结算效果 */
export function isActionCard(
  card: Card,
): card is Card & { kind: "skip" | "reverse" | "draw_two" } {
  return (
    card.kind === "skip" || card.kind === "reverse" || card.kind === "draw_two"
  );
}

/** 数字牌或功能牌（跳牌房规只为这两种牌开窗口，万能牌和 +4 落地后不开） */
export function isNumberOrActionCard(card: Card): boolean {
  return card.kind === "number" || isActionCard(card);
}

/**
 * 这张牌现在能不能出：与当前颜色同色，或与弃牌堆顶的牌面相同
 * （数字牌对数字、跳过对跳过、反转对反转、+2 对 +2）。
 * 万能牌和 +4 轮到自己时恒可出（「手里有同色牌就不该出 +4」是质疑的事，
 * 与出牌合法性无关）。
 */
export function canPlayCard(
  card: Card,
  currentColor: Color | null,
  discardTop: Card,
): boolean {
  if (isWildCard(card)) {
    return true;
  }
  if (card.color === currentColor) {
    return true;
  }
  if (card.kind === "number") {
    return discardTop.kind === "number" && card.value === discardTop.value;
  }
  return discardTop.kind === card.kind;
}

/**
 * 这张牌能不能用来跳弃牌堆顶：与顶牌完全相同——数字牌同色同数字，
 * 功能牌同色同种类；万能牌和 +4 不能用来跳。
 */
export function matchesTopForJump(card: Card, top: Card): boolean {
  if (isWildCard(card)) {
    return false;
  }
  if (card.kind === "number") {
    return (
      top.kind === "number" &&
      card.value === top.value &&
      card.color === top.color
    );
  }
  return top.kind === card.kind && card.color === top.color;
}

/** 跳牌房规开启且窗口对应的牌是数字牌/功能牌：窗口里能跳牌（其余只有报/抓 UNO 和到期） */
export function windowOpenToJumpIn(
  state: MatchState,
  window: PendingWindow,
): boolean {
  return state.houseRules.jumpIn && isNumberOrActionCard(window.card);
}

/**
 * 出牌前打出者手里有没有出牌前当前颜色的牌（万能牌和 +4 不算）——+4 被质疑
 * 成败的判定依据（有，质疑成功；没有，质疑失败）。必须在手牌减一之前调用：
 * 把 +4 作为最后一张打出时手里没有别的牌，质疑必然失败。
 */
export function hasColorCardBeforePlay(
  hand: Card[],
  currentColor: Color | null,
): boolean {
  if (currentColor === null) {
    return false;
  }
  return hand.some((card) => !isWildCard(card) && card.color === currentColor);
}

/**
 * 叠加的配对（规格用户故事 54/55/56）：顶牌是 +2（pendingDrawFour 为 null）
 * 时 +2 和 +4 都能接；顶牌是 +4（pendingDrawFour 记着质疑依据）时只有 +4 能接；
 * 万能牌不能接。叠加不要求颜色相同。getLegalActions 和 stackCard 共用这个
 * 判定，保证「列出来的叠加动作」和「提交叠加」不会分叉。
 */
export function canStackCard(card: Card, state: MatchState): boolean {
  if (card.kind === "wild_draw_four") {
    return true;
  }
  if (card.kind === "draw_two") {
    return state.pendingDrawFour === null;
  }
  return false;
}

/**
 * 上一张 +4 是出牌者的最后一张（他打出后手牌已空）时不能再叠加：
 * 这个等待摸牌回应阶段的合法动作只有质疑和接受摸牌——否则出牌者手牌为 0
 * 却不会获胜（规格：质疑不成功则出牌者获胜）。
 * 从 +4 落地到被指到的玩家行动之间没有别的动作会改出牌者的手牌，
 * 所以「现在手牌为空」与「打出的是最后一张」等价。
 */
export function stackBlockedByLastPlusFour(state: MatchState): boolean {
  return (
    state.pendingDrawFour !== null &&
    (state.hands[state.pendingDrawFour.actorIndex] ?? []).length === 0
  );
}
