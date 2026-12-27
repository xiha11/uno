import {
  getView,
  type ErrorMessageCode,
  type MatchEvent,
  type MatchView,
  type RoomSeat,
  type RoomSnapshot,
  type RoomSnapshotMessage,
} from "@uno/shared";
import type { Session } from "../connection.js";
import type { Room, RoomContext, RoomPlayer } from "./roomTypes.js";

// 快照与事件：按视角构建房间快照、向全体真人广播、把对局事件记到玩家名下。

export function sendError(
  session: Session,
  code: ErrorMessageCode,
  message: string,
): void {
  session.send({ type: "error", code, message });
}

export function buildSnapshot(room: Room, viewer: RoomPlayer): RoomSnapshot {
  const snapshot: RoomSnapshot = {
    roomCode: room.code,
    state: room.state,
    hostPlayerId: room.hostPlayerId,
    seats: room.players.map((player): RoomSeat => ({
      playerId: player.playerId,
      nickname: player.nickname,
      isAi: player.isAi,
      connected: player.isAi || player.session !== undefined,
      // 托管＝对局中断线的真人座位：断线即接管、重连即收回，由在线状态
      // 推导所以永远不会漏改；大厅/结算里的断线座位按大厅规则保留，不标托管
      takeover:
        room.state === "match" && !player.isAi && player.session === undefined,
    })),
    houseRules: { ...room.houseRules },
    you: { playerId: viewer.playerId },
  };
  if (
    (room.state === "match" || room.state === "result") &&
    room.match !== undefined
  ) {
    // 对局视图按收件人过滤：自己的手牌完整可见，别人只有张数；结算里继续带（含 result）
    snapshot.match = getView(room.match, viewer.playerId);
  }
  return snapshot;
}

/** 状态变化后向房间里每位真人下发各自过滤后的快照；AI 没有连接，收不到 */
export function broadcastSnapshot(ctx: RoomContext, room: Room): void {
  for (const player of room.players) {
    const message: RoomSnapshotMessage = {
      type: "room_snapshot",
      room: buildSnapshot(room, player),
      // 每条快照都带服务器时间，客户端据此校准时钟
      serverTime: ctx.clock.now(),
      // 本回合的截止时间；不计时（大厅、单人加 AI、轮到 AI 或断线真人、
      // 期限已用于到期代作）时是 null
      turnDeadline:
        room.turnDeadline !== undefined && !room.turnDeadline.actedOnTimeout
          ? room.turnDeadline.at
          : null,
      // 响应窗口的截止时间（开窗时刻 + 开窗那一刻定下的时长）；
      // 没有响应窗口时是 null
      windowDeadline:
        room.responseWindow !== undefined
          ? room.responseWindow.at + room.responseWindow.timeoutMs
          : null,
    };
    // 对局事件随快照下发：发给本人后清掉他的积压队列
    if (room.match !== undefined && player.pendingEvents.length > 0) {
      message.events = player.pendingEvents;
      player.pendingEvents = [];
    }
    player.session?.send(message);
  }
}

/** 这次对局状态变化产生的事件，记到每位玩家的名下，等下次广播随快照带走 */
export function appendEvents(room: Room, events: MatchEvent[]): void {
  if (events.length === 0) {
    return;
  }
  for (const player of room.players) {
    player.pendingEvents.push(...events);
  }
}

/** 用第一位玩家的视角取当前对局视图（阶段与公共字段对所有玩家一致） */
export function firstPlayerView(room: Room): MatchView | undefined {
  const match = room.match;
  const viewer = room.players[0];
  if (match === undefined || viewer === undefined) {
    return undefined;
  }
  return getView(match, viewer.playerId);
}
