import {
  createMatch,
  ERROR_CODES,
  getOpeningEvents,
  NOT_ENOUGH_PLAYERS_TEXT,
  type IllegalActionReason,
  type MatchAction,
} from "@uno/shared";
import type { Session } from "../connection.js";
import { scheduleAutoActionIfNeeded } from "./autoAction.js";
import { findPlayerBySession, touchRoom } from "./lifecycle.js";
import { requireHostRoom, requireLobby } from "./membership.js";
import { commitAction } from "./roomMatch.js";
import type { RoomContext } from "./roomTypes.js";
import { appendEvents, broadcastSnapshot, sendError } from "./snapshot.js";
import { cancelAutoActionTimers, cancelDisconnectTimers } from "./timerOps.js";
import { scheduleTurnDeadline } from "./turnDeadline.js";

// 对局入口：开始对局、再来一局、真人的对局动作。守卫（房主、大厅）在
// membership.ts；动作的提交与结算在 roomMatch.ts，开局重排直接调用
// autoAction / turnDeadline（与 roomMatch 的 afterMatchChange 序列不同，
// 见 handleStartMatch 的注释）。

/** 动作被拒的原因文案；reason 是规则引擎给出的，服务器不重新判断 */
const ILLEGAL_ACTION_TEXTS: Record<IllegalActionReason, string> = {
  not_your_turn: "还没轮到你",
  wrong_phase: "现在不能这样操作",
  illegal_card: "这张牌现在不能出",
  unknown_card: "没有这张牌",
};
const NOT_IN_RESULT_TEXT = "只有对局结束后才能再来一局";
/** 对局的随机种子取值空间：uint32，与规则引擎的种子归一化一致 */
const MATCH_SEED_EXCLUSIVE = 2 ** 32;

/** 真人的对局动作：从连接反查房间，成功广播新快照，失败只回发给发信人 */
export function handleMatchAction(
  ctx: RoomContext,
  session: Session,
  action: MatchAction,
): void {
  const room = ctx.sessionRooms.get(session);
  if (room === undefined) {
    sendError(
      session,
      ERROR_CODES.ILLEGAL_ACTION,
      ILLEGAL_ACTION_TEXTS.wrong_phase,
    );
    return;
  }
  const player = findPlayerBySession(room, session);
  if (player === undefined) {
    sendError(
      session,
      ERROR_CODES.ILLEGAL_ACTION,
      ILLEGAL_ACTION_TEXTS.wrong_phase,
    );
    return;
  }
  // 真人发来的对局动作算操作：重排空闲定时器。动作被规则引擎拒绝也算——
  // 他确实在操作；commitAction 内部不再重排（它同样被服务器推进复用）。
  touchRoom(ctx, room);
  const result = commitAction(ctx, room, player.playerId, action);
  if (!result.ok) {
    sendError(
      session,
      ERROR_CODES.ILLEGAL_ACTION,
      ILLEGAL_ACTION_TEXTS[result.reason],
    );
  }
}

/** 再来一局：仅房主、仅结算；房间带着座位和房规回到大厅，对局清掉 */
export function handleRematch(ctx: RoomContext, session: Session): void {
  const room = requireHostRoom(ctx, session);
  if (room === undefined) {
    return;
  }
  if (room.state !== "result") {
    // 只有对局结束后才能再来一局
    sendError(session, ERROR_CODES.NOT_IN_RESULT, NOT_IN_RESULT_TEXT);
    return;
  }
  room.state = "lobby";
  room.match = undefined;
  // 对局清掉，回合期限与响应窗口的定时器随之作废；遗留的自动行动
  // 定时器一并取消（到期也不会再有对局可行动）
  cancelAutoActionTimers(room);
  room.cancelTurnDeadlineTimer();
  room.cancelWindowTimer();
  room.turnDeadline = undefined;
  room.responseWindow = undefined;
  // 对局的事件队列随对局一起清掉，再来一局从开局事件重新开始
  for (const player of room.players) {
    player.pendingEvents = [];
  }
  touchRoom(ctx, room);
  broadcastSnapshot(ctx, room);
}

/** 开始对局：仅房主、仅大厅、至少 2 名玩家；对局对象存在房间上 */
export function handleStartMatch(ctx: RoomContext, session: Session): void {
  const room = requireHostRoom(ctx, session);
  if (room === undefined) {
    return;
  }
  if (!requireLobby(room, session)) {
    return;
  }
  if (room.players.length < 2) {
    sendError(session, ERROR_CODES.NOT_ENOUGH_PLAYERS, NOT_ENOUGH_PLAYERS_TEXT);
    return;
  }
  const match = createMatch({
    seed: ctx.random.nextInt(MATCH_SEED_EXCLUSIVE),
    houseRules: room.houseRules,
    players: room.players.map((player) => ({
      playerId: player.playerId,
      isAi: player.isAi,
    })),
  });
  room.state = "match";
  room.match = match;
  // 新对局从零开始：上一局的窗口打开时刻不带走；大厅里断线座位的保留
  // 定时器随之作废——对局中断线座位保留到对局结束，到期移出改在结算时重新排
  room.responseWindow = undefined;
  cancelDisconnectTimers(room);
  // 开局事件（match_started 加首张效果）随开局那次广播下发
  appendEvents(room, getOpeningEvents(match));
  touchRoom(ctx, room);
  // 先重排定时器再广播：开局快照就要带起始玩家的回合截止时间
  scheduleAutoActionIfNeeded(ctx, room);
  scheduleTurnDeadline(ctx, room, "new_turn");
  broadcastSnapshot(ctx, room);
}
