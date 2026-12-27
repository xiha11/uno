import {
  getView,
  pickAutoColor,
  pickAutoSwapTarget,
  type Match,
  type MatchAction,
  type MatchView,
} from "@uno/shared";
import { commitAction } from "./roomMatch.js";
import type { Room, RoomContext, RoomPlayer } from "./roomTypes.js";

// 自动行动的失败回退：按阶段给出默认动作并提交最保守的一步。
// 回合期限到点的代作（turnDeadline.ts）也复用这里的默认动作。

/**
 * 按阶段给出默认动作（自动行动回退和回合期限代作共用）：等待出牌摸一张，
 * 等待出摸到的牌保留；等待选择时选颜色按 AI 的规则（手里最多的颜色，
 * 平局按固定顺序）、7/0 换牌按规则引擎的自动选择（手牌最少的其他玩家，
 * 并列取座位靠前）；等待摸牌回应接受摸牌。
 * 响应窗口和已结束没有默认动作，返回 null。
 */
export function defaultActionForPhase(
  match: Match,
  playerId: string,
  view: MatchView,
): MatchAction | null {
  if (view.phase === "awaiting_play") {
    return { type: "draw" };
  }
  if (view.phase === "awaiting_play_drawn") {
    return { type: "keep_drawn" };
  }
  if (view.phase === "awaiting_choice") {
    if (view.pendingChoice?.kind === "swap_target") {
      return {
        type: "choose_swap_target",
        targetPlayerId: pickAutoSwapTarget(match, playerId),
      };
    }
    return { type: "choose_color", color: pickAutoColor(match, playerId) };
  }
  if (view.phase === "awaiting_draw_response") {
    return { type: "accept_draw" };
  }
  return null;
}

/**
 * 自动行动的回退：按当前阶段提交最保守的动作（规格里期限到点的默认动作和
 * 规则引擎的自动选择）。策略动作被规则引擎拒绝、或失败重试仍不成功时走
 * 这里。响应窗口不回退——窗口里的可选动作不发生即视为放弃，由窗口计时
 * 兜底；其余阶段提交失败（例如回退动作同样被拒）就保持当前状态。
 */
export function runAutoActionFallback(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
): void {
  const match = room.match;
  if (room.state !== "match" || match === undefined) {
    return;
  }
  const view = getView(match, player.playerId);
  const action = defaultActionForPhase(match, player.playerId, view);
  if (action === null) {
    // 响应窗口和已结束：不回退
    return;
  }
  commitAction(ctx, room, player.playerId, action);
}
