import { ERROR_CODES, type ReconnectMessage } from "@uno/shared";
import type { Session } from "../connection.js";
import {
  findPlayerBySession,
  rejectIfAlreadyInRoom,
  removePlayer,
  touchRoom,
  unbind,
} from "./lifecycle.js";
import type { Room, RoomContext, RoomPlayer } from "./roomTypes.js";
import { ROOM_NOT_FOUND_TEXT } from "./roomTypes.js";
import { broadcastSnapshot, sendError } from "./snapshot.js";
import {
  cancelAutoActionTimersForSeat,
  cancelDisconnectTimersForSeat,
  guardTimerCallback,
} from "./timerOps.js";

// 在线状态：断线（对局中断线托管、大厅和结算的座位保留、断线房主转移）
// 与重连（收回控制权）。断线之后的重排（自动行动、回合期限）经 ctx 注入
// ——这两个实现在 autoAction/turnDeadline，它们依赖 roomMatch，roomMatch
// 又依赖这里的 scheduleLobbyGraceTimer，直接 import 会成环。

/**
 * 大厅/结算断线：给座位排保留定时器，到期等同主动离开（移出座位，
 * 他是房主则按现有的离开规则转移房主）。重复排时先取消旧的，
 * 保留期从最后一次断线重新起算。
 */
export function scheduleLobbyGraceTimer(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
): void {
  cancelDisconnectTimersForSeat(room, player, "lobby_grace");
  const cancel = ctx.clock.setTimeout(() => {
    guardTimerCallback(room, "大厅保留定时器回调", () => {
      // 会话还在说明定时器本应已被取消（重连/移出路径）：兜底不再移出
      if (player.session !== undefined) {
        return;
      }
      // 保留到期是服务器推进，不是真人操作：不重排空闲定时器
      removePlayer(ctx, room, player, false);
    });
  }, ctx.lobbyDisconnectGraceMs);
  room.disconnectTimers.push({ player, kind: "lobby_grace", cancel });
}

/**
 * 对局中断线的是房主：排转移定时器，到期把房主转给加入最早的真人座位
 * （不论那个座位是否在线），不转回。座位本身保留到对局结束，对局不受影响。
 */
function scheduleHostTransferTimer(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
): void {
  cancelDisconnectTimersForSeat(room, player, "host_transfer");
  const cancel = ctx.clock.setTimeout(() => {
    guardTimerCallback(room, "房主转移定时器回调", () => {
      if (
        room.hostPlayerId !== player.playerId ||
        player.session !== undefined
      ) {
        // 已经不是房主或已重连（定时器本应已被取消）：什么都不做
        return;
      }
      const earliestHuman = room.players.find(
        (current) => !current.isAi && current !== player,
      );
      if (earliestHuman === undefined) {
        // 没有别的真人（例如房主加 AI 的房间）：房主身份保留，等对局结束
        // 后按大厅规则处理
        return;
      }
      room.hostPlayerId = earliestHuman.playerId;
      broadcastSnapshot(ctx, room);
    });
  }, ctx.lobbyDisconnectGraceMs);
  room.disconnectTimers.push({ player, kind: "host_transfer", cancel });
}

/**
 * 对局中断线：座位保留到对局结束、立即托管（快照 takeover 为 true，轮到
 * 他时按托管自动行动）；断线的是房主时另排转移定时器，60 秒后房主转给
 * 加入最早的真人，座位和对局都不受影响。解除绑定，其余真人收到新快照。
 */
export function handleDisconnectDuringMatch(
  ctx: RoomContext,
  session: Session,
  room: Room,
): void {
  const player = findPlayerBySession(room, session);
  if (player === undefined) {
    return;
  }
  player.session = undefined;
  unbind(ctx, room, session);
  if (room.hostPlayerId === player.playerId) {
    scheduleHostTransferTimer(ctx, room, player);
  }
  // 断线是服务器侧的状态变化，不是真人操作：不重排空闲定时器
  ctx.scheduleAutoActionIfNeeded(room);
  ctx.scheduleTurnDeadline(room, "keep");
  broadcastSnapshot(ctx, room);
}

/**
 * 大厅或结算里断线：座位保留 lobbyDisconnectGraceMs，到期等同主动离开
 * （移出座位，他是房主则按现有的离开规则转移房主）；其余真人收到座位
 * 断线的新快照。绑定解除。
 */
export function handleDisconnectOutsideMatch(
  ctx: RoomContext,
  session: Session,
  room: Room,
): void {
  const player = findPlayerBySession(room, session);
  if (player === undefined) {
    return;
  }
  player.session = undefined;
  unbind(ctx, room, session);
  // 断线是服务器侧的状态变化，不是真人操作：不重排空闲定时器
  scheduleLobbyGraceTimer(ctx, room, player);
  broadcastSnapshot(ctx, room);
}

/**
 * 重连：按凭据找回房间和座位，把这条连接绑定上去。
 * 找不到（凭据无效、房间已删除、座位已被移出）一律回 room_not_found；
 * 已在某个房间里的连接沿用 already_in_room 检查，房间状态不变。
 * 座位还绑着旧连接时以新连接为准：旧连接收到 kicked(replaced) 并被关闭，
 * 它此后发来的任何消息都由通路层按「没加入房间」兜住。
 * 绑定成功后收回控制权：取消这个座位名下的自动行动定时器，让真人自己
 * 行动（回合计时的期限不动）；随后下发原凭据和不带事件的完整快照。
 */
export function handleReconnect(
  ctx: RoomContext,
  message: ReconnectMessage,
  session: Session,
): void {
  if (rejectIfAlreadyInRoom(ctx, session)) {
    return;
  }
  let foundRoom: Room | undefined;
  let foundPlayer: RoomPlayer | undefined;
  for (const room of ctx.rooms.values()) {
    const player = room.players.find(
      (current) => current.credential === message.credential,
    );
    if (player !== undefined) {
      foundRoom = room;
      foundPlayer = player;
      break;
    }
  }
  if (foundRoom === undefined || foundPlayer === undefined) {
    sendError(session, ERROR_CODES.ROOM_NOT_FOUND, ROOM_NOT_FOUND_TEXT);
    return;
  }
  const room = foundRoom;
  const player = foundPlayer;
  // 同一座位以新连接为准：先解绑再关闭旧连接，它关闭时的 handleClose
  // 就碰不到这个房间了
  const oldSession = player.session;
  if (oldSession !== undefined) {
    oldSession.send({ type: "kicked", reason: "replaced" });
    unbind(ctx, room, oldSession);
    oldSession.close();
  }
  player.session = session;
  ctx.sessionRooms.set(session, room);
  touchRoom(ctx, room);
  // 收回控制权：座位回到真人手里，取消他名下的自动行动定时器和断线定时器
  //（大厅保留、房主转移，如有）；正轮到他且对局在限时阶段时，从重连时刻
  // 起给他这个回合排一个新的 30 秒期限（轮到别人时期限保持原样）
  cancelAutoActionTimersForSeat(room, player);
  cancelDisconnectTimersForSeat(room, player);
  ctx.scheduleTurnDeadline(room, "restart", player);
  session.send({ type: "room_joined", credential: player.credential });
  // 重连的第一份快照不带事件：断线期间积攒的旧事件随重连清掉，界面以
  // 快照为准（其他人照常在这次广播里拿到各自的积压事件）
  player.pendingEvents = [];
  broadcastSnapshot(ctx, room);
}
