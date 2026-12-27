import {
  ERROR_CODES,
  MAX_PLAYERS,
  ROOM_CODE_CHARSET,
  ROOM_CODE_LENGTH,
  ROOM_FULL_TEXT,
  type CreateRoomMessage,
  type JoinRoomMessage,
  type RemoveSeatMessage,
  type SetHouseRulesMessage,
} from "@uno/shared";
import type { Session } from "../connection.js";
import {
  findPlayerBySession,
  rejectIfAlreadyInRoom,
  removePlayer,
  touchRoom,
} from "./lifecycle.js";
import { resolveNickname } from "./nickname.js";
import { handleDisconnectDuringMatch } from "./presence.js";
import {
  INVALID_MESSAGE_TEXT,
  ROOM_NOT_FOUND_TEXT,
  type Room,
  type RoomContext,
  type RoomPlayer,
} from "./roomTypes.js";
import { broadcastSnapshot, sendError } from "./snapshot.js";

// 房间成员资格：建房与加入、离开、房主移出座位、添加 AI、改房规；连同
// 房主与大厅的守卫、凭据与房间码的生成。对局入口（开始对局、再来一局、
// 真人动作）在 matchEntry.ts，两者都由组合根 rooms.ts 分发。

/** 凭据：32 个十六进制字符，128 位随机性，不可猜测 */
const CREDENTIAL_LENGTH = 32;
const CREDENTIAL_CHARSET = "0123456789abcdef";
const NOT_HOST_TEXT = "只有房主可以这样做";
const NOT_IN_LOBBY_TEXT = "只有在大厅里才能这样做";
const ROOM_IN_MATCH_TEXT = "该房间正在对局，暂时无法加入";

function nextIntString(
  ctx: RoomContext,
  charset: string,
  length: number,
): string {
  let text = "";
  for (let i = 0; i < length; i += 1) {
    text += charset[ctx.random.nextInt(charset.length)];
  }
  return text;
}

function newCredential(ctx: RoomContext): string {
  return nextIntString(ctx, CREDENTIAL_CHARSET, CREDENTIAL_LENGTH);
}

function newRoomCode(ctx: RoomContext): string {
  for (;;) {
    const code = nextIntString(ctx, ROOM_CODE_CHARSET, ROOM_CODE_LENGTH);
    if (!ctx.rooms.has(code)) {
      return code;
    }
  }
}

/**
 * 房主校验：连接不在任何房间里，或不是当前房主的连接时回 not_host。
 * 通过时返回房间；失败时已回过错误，调用点直接返回即可。
 */
export function requireHostRoom(
  ctx: RoomContext,
  session: Session,
): Room | undefined {
  const room = ctx.sessionRooms.get(session);
  if (room === undefined) {
    // 不在房间里就不是房主
    sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
    return undefined;
  }
  const host = room.players.find(
    (current) => current.playerId === room.hostPlayerId,
  );
  if (host === undefined || host.session !== session) {
    sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
    return undefined;
  }
  return room;
}

/** 大厅状态校验：只有在大厅里才能调整座位、房规、加 AI、开始对局 */
export function requireLobby(room: Room, session: Session): boolean {
  if (room.state !== "lobby") {
    sendError(session, ERROR_CODES.NOT_IN_LOBBY, NOT_IN_LOBBY_TEXT);
    return false;
  }
  return true;
}

export function handleLeaveRoom(ctx: RoomContext, session: Session): void {
  const room = ctx.sessionRooms.get(session);
  if (room === undefined) {
    // 不在任何房间里：忽略
    return;
  }
  const player = findPlayerBySession(room, session);
  if (player === undefined) {
    return;
  }
  if (room.state === "match") {
    // 对局中离开等同断线：座位保留到对局结束，托管由自动行动接管
    handleDisconnectDuringMatch(ctx, session, room);
    return;
  }
  removePlayer(ctx, room, player, true);
}

export function handleRemoveSeat(
  ctx: RoomContext,
  message: RemoveSeatMessage,
  session: Session,
): void {
  const room = requireHostRoom(ctx, session);
  if (room === undefined) {
    return;
  }
  if (!requireLobby(room, session)) {
    // 只有大厅里可以调整座位
    return;
  }
  const target = room.players.find(
    (current) => current.playerId === message.playerId,
  );
  if (target === undefined) {
    // 目标座位不存在：忽略
    return;
  }
  if (target.session === session) {
    // 房主对自己调用等同主动离开：不发 kicked
    removePlayer(ctx, room, target, true);
    return;
  }
  if (target.isAi) {
    // AI 座位直接移除，没有人需要收 kicked
    removePlayer(ctx, room, target, true);
    return;
  }
  target.session?.send({ type: "kicked", reason: "removed" });
  removePlayer(ctx, room, target, true);
}

/** AI 昵称：AI 加房间级递增序号，同一房间里不重名 */
function nextAiNickname(room: Room): string {
  room.nextAiNumber += 1;
  return `AI${room.nextAiNumber}`;
}

/** 添加 AI：仅房主、仅大厅、座位未满；AI 没有连接和凭据 */
export function handleAddAi(ctx: RoomContext, session: Session): void {
  const room = requireHostRoom(ctx, session);
  if (room === undefined) {
    return;
  }
  if (!requireLobby(room, session)) {
    return;
  }
  if (room.players.length >= MAX_PLAYERS) {
    sendError(session, ERROR_CODES.ROOM_FULL, ROOM_FULL_TEXT);
    return;
  }
  const player: RoomPlayer = {
    playerId: ctx.newPlayerId(),
    nickname: nextAiNickname(room),
    isAi: true,
    credential: "",
    pendingEvents: [],
  };
  room.players.push(player);
  touchRoom(ctx, room);
  broadcastSnapshot(ctx, room);
}

/** 设置房规：仅房主、仅大厅；成功后更新房规并广播快照 */
export function handleSetHouseRules(
  ctx: RoomContext,
  message: SetHouseRulesMessage,
  session: Session,
): void {
  const room = requireHostRoom(ctx, session);
  if (room === undefined) {
    return;
  }
  if (!requireLobby(room, session)) {
    // 只有大厅里可以调整房规
    return;
  }
  room.houseRules = {
    stacking: message.houseRules.stacking,
    sevenZero: message.houseRules.sevenZero,
    jumpIn: message.houseRules.jumpIn,
  };
  touchRoom(ctx, room);
  broadcastSnapshot(ctx, room);
}

/** 房间码去掉首尾空白、转大写后必须是 4 个合法字符 */
function isRoomCodeFormat(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) {
    return false;
  }
  for (const char of code) {
    if (!ROOM_CODE_CHARSET.includes(char)) {
      return false;
    }
  }
  return true;
}

export function handleCreateRoom(
  ctx: RoomContext,
  message: CreateRoomMessage,
  session: Session,
): void {
  if (rejectIfAlreadyInRoom(ctx, session)) {
    return;
  }
  const resolved = resolveNickname(ctx, message.nickname);
  if (!resolved.ok) {
    sendError(session, ERROR_CODES.INVALID_MESSAGE, INVALID_MESSAGE_TEXT);
    return;
  }
  const player: RoomPlayer = {
    playerId: ctx.newPlayerId(),
    nickname: resolved.nickname,
    isAi: false,
    credential: newCredential(ctx),
    session,
    pendingEvents: [],
  };
  const room: Room = {
    code: newRoomCode(ctx),
    state: "lobby",
    hostPlayerId: player.playerId,
    players: [player],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    nextAiNumber: 0,
    cancelIdleTimer: () => {},
    autoActionTimers: [],
    disconnectTimers: [],
    cancelTurnDeadlineTimer: () => {},
    cancelWindowTimer: () => {},
  };
  ctx.rooms.set(room.code, room);
  ctx.sessionRooms.set(session, room);
  touchRoom(ctx, room);
  session.send({ type: "room_joined", credential: player.credential });
  broadcastSnapshot(ctx, room);
}

export function handleJoinRoom(
  ctx: RoomContext,
  message: JoinRoomMessage,
  session: Session,
): void {
  if (rejectIfAlreadyInRoom(ctx, session)) {
    return;
  }
  const resolved = resolveNickname(ctx, message.nickname);
  if (!resolved.ok) {
    sendError(session, ERROR_CODES.INVALID_MESSAGE, INVALID_MESSAGE_TEXT);
    return;
  }
  const code = message.roomCode.trim().toUpperCase();
  if (!isRoomCodeFormat(code)) {
    sendError(session, ERROR_CODES.INVALID_MESSAGE, INVALID_MESSAGE_TEXT);
    return;
  }
  const room = ctx.rooms.get(code);
  if (room === undefined) {
    sendError(session, ERROR_CODES.ROOM_NOT_FOUND, ROOM_NOT_FOUND_TEXT);
    return;
  }
  if (room.state !== "lobby") {
    // 只有大厅里可以加入
    sendError(session, ERROR_CODES.ROOM_IN_MATCH, ROOM_IN_MATCH_TEXT);
    return;
  }
  if (room.players.length >= MAX_PLAYERS) {
    sendError(session, ERROR_CODES.ROOM_FULL, ROOM_FULL_TEXT);
    return;
  }
  const player: RoomPlayer = {
    playerId: ctx.newPlayerId(),
    nickname: resolved.nickname,
    isAi: false,
    credential: newCredential(ctx),
    session,
    pendingEvents: [],
  };
  room.players.push(player);
  ctx.sessionRooms.set(session, room);
  touchRoom(ctx, room);
  session.send({ type: "room_joined", credential: player.credential });
  broadcastSnapshot(ctx, room);
}
