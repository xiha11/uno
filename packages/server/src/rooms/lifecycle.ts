import { ERROR_CODES } from "@uno/shared";
import type { Session } from "../connection.js";
import {
  ALREADY_IN_ROOM_TEXT,
  ROOM_EXPIRED_TEXT,
  type Room,
  type RoomContext,
  type RoomPlayer,
} from "./roomTypes.js";
import { broadcastSnapshot, sendError } from "./snapshot.js";
import {
  cancelAutoActionTimers,
  cancelDisconnectTimers,
  cancelDisconnectTimersForSeat,
  guardTimerCallback,
} from "./timerOps.js";

// 房间生命周期：空闲过期删除、删房、把玩家移出座位；连同「连接与房间的
// 绑定」的三个辅助（解绑、按连接找座位、已在房间校验）——删房和移出座位
// 要解绑，presence 的断线与重连要用同一组辅助，放在这一层避免循环依赖。

/** 房间空闲多久删除：自创建或最近一次真人操作起算（规格：房间空闲 2 小时自动删除） */
export const ROOM_IDLE_EXPIRE_MS = 2 * 60 * 60 * 1000;

/** 解绑只在「这条连接当前绑定的就是本房间」时做，绝不解掉别的房间的绑定 */
export function unbind(ctx: RoomContext, room: Room, session: Session): void {
  if (ctx.sessionRooms.get(session) === room) {
    ctx.sessionRooms.delete(session);
  }
}

/** 按连接找房间里的玩家：这条连接绑定的座位 */
export function findPlayerBySession(
  room: Room,
  session: Session,
): RoomPlayer | undefined {
  return room.players.find((current) => current.session === session);
}

/** 同一连接已在某个房间里时回 already_in_room，绝不覆盖旧绑定 */
export function rejectIfAlreadyInRoom(
  ctx: RoomContext,
  session: Session,
): boolean {
  if (ctx.sessionRooms.get(session) !== undefined) {
    sendError(session, ERROR_CODES.ALREADY_IN_ROOM, ALREADY_IN_ROOM_TEXT);
    return true;
  }
  return false;
}

function deleteRoom(ctx: RoomContext, room: Room): void {
  room.cancelIdleTimer();
  cancelAutoActionTimers(room);
  cancelDisconnectTimers(room);
  room.cancelTurnDeadlineTimer();
  room.cancelWindowTimer();
  ctx.rooms.delete(room.code);
  for (const player of room.players) {
    if (player.session !== undefined) {
      unbind(ctx, room, player.session);
    }
  }
}

/** 空闲过期：向仍在房间里的每位真人提示并删除房间（绑定随之解除） */
function expireRoom(ctx: RoomContext, room: Room): void {
  for (const player of room.players) {
    player.session?.send({
      type: "error",
      code: ERROR_CODES.ROOM_EXPIRED,
      message: ROOM_EXPIRED_TEXT,
    });
  }
  deleteRoom(ctx, room);
}

/**
 * 每次真人操作都重排空闲定时器（建房、加入、离开、被移出、添加 AI、
 * 改房规、开始对局、再来一局、重连、对局中的动作）。「空闲」指 2 小时内
 * 没有任何真人操作：服务器自己推进的对局变化不重排——AI 行动、超时代作、
 * 响应窗口到期结算、自动选色、断线、断线保留到期、房主转移——否则两个
 * 挂机真人被回合计时代作摸牌就能让房间永远不过期，一直占着内存。
 */
export function touchRoom(ctx: RoomContext, room: Room): void {
  room.cancelIdleTimer();
  room.cancelIdleTimer = ctx.clock.setTimeout(() => {
    // 定时器回调的异常防护：空闲过期失败不允许带崩整个服务器进程
    guardTimerCallback(room, "空闲过期定时器回调", () => expireRoom(ctx, room));
  }, ROOM_IDLE_EXPIRE_MS);
}

/**
 * 把一位玩家移出房间：座位释放，其余真人收到新快照；
 * 房主离开时房主立即转给加入最早的真人（不转回）；没有真人时删除房间。
 * 移出者与房间的绑定在这里解除，之后其连接可以建房或再加入。
 * byPlayerAction：是不是真人操作（主动离开、房主移出座位）——只有真人
 * 操作重排空闲定时器；断线保留到期走这里时是服务器推进，不重排。
 */
export function removePlayer(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
  byPlayerAction: boolean,
): void {
  const index = room.players.indexOf(player);
  if (index === -1) {
    return;
  }
  const wasHost = room.hostPlayerId === player.playerId;
  room.players.splice(index, 1);
  if (player.session !== undefined) {
    unbind(ctx, room, player.session);
  }
  // 玩家变动会改变座位的在线状态：作废旧的和被移出者名下的全部定时器
  cancelDisconnectTimersForSeat(room, player);
  cancelAutoActionTimers(room);
  room.cancelTurnDeadlineTimer();
  room.cancelWindowTimer();
  room.turnDeadline = undefined;
  room.responseWindow = undefined;
  if (!room.players.some((current) => !current.isAi)) {
    // 房间里没有真人了：房间删除，无人需要通知
    deleteRoom(ctx, room);
    return;
  }
  if (wasHost) {
    const earliestHuman = room.players.find((current) => !current.isAi);
    if (earliestHuman !== undefined) {
      room.hostPlayerId = earliestHuman.playerId;
    }
  }
  if (byPlayerAction) {
    touchRoom(ctx, room);
  }
  broadcastSnapshot(ctx, room);
}
