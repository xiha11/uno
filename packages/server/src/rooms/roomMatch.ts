import {
  submitAction,
  type IllegalActionReason,
  type MatchAction,
  type MatchResult,
} from "@uno/shared";
import { scheduleLobbyGraceTimer } from "./presence.js";
import type { Room, RoomContext } from "./roomTypes.js";
import {
  appendEvents,
  broadcastSnapshot,
  firstPlayerView,
} from "./snapshot.js";

// 对局动作的提交与落账：真人动作和服务器推进（AI、托管、超时代作、
// 响应窗口到期结算）共用的提交路径。空闲定时器的重排不在这一层：
// 调用方既有真人动作（handleMatchAction 自己重排）也有服务器推进，
// 只有前者算操作。

/**
 * 把一个对局动作提交给规则引擎并把成功的结果落进房间：
 * 更新对局、事件记到玩家名下、广播带事件的快照。
 * 失败返回原因且状态不变；房间不在对局中一律按 wrong_phase 拒绝。
 */
export function commitAction(
  ctx: RoomContext,
  room: Room,
  playerId: string,
  action: MatchAction,
): { ok: false; reason: IllegalActionReason } | { ok: true } {
  const match = room.match;
  if (room.state !== "match" || match === undefined) {
    return { ok: false, reason: "wrong_phase" };
  }
  const result = submitAction(match, playerId, action);
  if (!result.ok) {
    return result;
  }
  applyMatchResult(ctx, room, result);
  return { ok: true };
}

/**
 * 把规则引擎的成功结果落进房间（commitAction 和响应窗口到期共用）：
 * 更新对局、事件记到玩家名下、广播带事件的快照。
 * 规则引擎进入已结束时房间切到结算，对局对象保留，快照继续带各人的结算视图。
 */
export function applyMatchResult(
  ctx: RoomContext,
  room: Room,
  result: Extract<MatchResult, { ok: true }>,
): void {
  room.match = result.match;
  if (firstPlayerView(room)?.phase === "finished") {
    room.state = "result";
    // 对局结束时仍断线的真人按大厅处理：排保留定时器，到期移出
    for (const player of room.players) {
      if (!player.isAi && player.session === undefined) {
        scheduleLobbyGraceTimer(ctx, room, player);
      }
    }
  }
  appendEvents(room, result.events);
  // 先重排定时器再广播：快照要带本次状态变化之后的回合截止时间
  ctx.afterMatchChange(room);
  broadcastSnapshot(ctx, room);
}
