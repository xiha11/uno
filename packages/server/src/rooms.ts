import {
  ERROR_CODES,
  type ClientMessage,
  type CreateRoomMessage,
  type ErrorMessageCode,
  type HouseRules,
  type RoomSeat,
  type RoomSnapshot,
  type RoomState,
} from "@uno/shared";
import type { Session } from "./connection.js";
import type { RandomSource } from "./random.js";

// 房间：建房、加入、大厅快照。房间逻辑独立于通路（connection.ts）。
// 离开、踢人、房主转移、空闲过期删除留给后半；座位上保留着真人当前
// 绑定的连接（RoomMember.session），接入点见 notes/handoff.md 的「#5 后端 a」。

export const MAX_SEATS = 8;
export const NICKNAME_MAX_LENGTH = 16;
/** 房间码字符集：大写字母和数字去掉 0、O、1、I，共 32 个 */
export const ROOM_CODE_CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 4;
/** 凭据：32 个十六进制字符，128 位随机性，不可猜测 */
const CREDENTIAL_LENGTH = 32;
const CREDENTIAL_CHARSET = "0123456789abcdef";
const RANDOM_NICKNAME_PREFIX = "玩家";

const INVALID_MESSAGE_TEXT = "消息格式不正确，已被拒绝";

interface RoomMember {
  playerId: string;
  nickname: string;
  isAi: boolean;
  /** 匿名重连凭据；只发给本人，绝不出现在其他真人的消息里 */
  credential: string;
  /** 真人当前绑定的连接；断线保留座位、重连挤位留给后半 */
  session: Session;
}

interface Room {
  code: string;
  state: RoomState;
  hostPlayerId: string;
  /** 座位按加入顺序排列 */
  members: RoomMember[];
  houseRules: HouseRules;
}

export interface RoomRegistry {
  /** 处理房间里可用的客户端消息；heartbeat 由通路层处理，不进这里 */
  handleMessage(message: ClientMessage, session: Session): void;
}

export interface RoomRegistryOptions {
  random: RandomSource;
}

export function createRoomRegistry(options: RoomRegistryOptions): RoomRegistry {
  const { random } = options;
  const rooms = new Map<string, Room>();
  let nextPlayerNumber = 0;

  function newPlayerId(): string {
    nextPlayerNumber += 1;
    return `p${nextPlayerNumber}`;
  }

  function nextIntString(charset: string, length: number): string {
    let text = "";
    for (let i = 0; i < length; i += 1) {
      text += charset[random.nextInt(charset.length)];
    }
    return text;
  }

  function newCredential(): string {
    return nextIntString(CREDENTIAL_CHARSET, CREDENTIAL_LENGTH);
  }

  function newRoomCode(): string {
    for (;;) {
      const code = nextIntString(ROOM_CODE_CHARSET, ROOM_CODE_LENGTH);
      if (!rooms.has(code)) {
        return code;
      }
    }
  }

  function newRandomNickname(): string {
    const number = String(random.nextInt(10_000)).padStart(4, "0");
    return `${RANDOM_NICKNAME_PREFIX}${number}`;
  }

  function sendError(
    session: Session,
    code: ErrorMessageCode,
    message: string,
  ): void {
    session.send({ type: "error", code, message });
  }

  /** 去掉首尾空白；空白后为空用随机昵称；超过 16 个字符视为结构不合法 */
  function resolveNickname(
    nickname: string | undefined,
  ): { ok: true; nickname: string } | { ok: false } {
    const trimmed = (nickname ?? "").trim();
    if (trimmed.length > NICKNAME_MAX_LENGTH) {
      return { ok: false };
    }
    if (trimmed.length === 0) {
      return { ok: true, nickname: newRandomNickname() };
    }
    return { ok: true, nickname: trimmed };
  }

  function buildSnapshot(room: Room, viewer: RoomMember): RoomSnapshot {
    return {
      roomCode: room.code,
      state: room.state,
      hostPlayerId: room.hostPlayerId,
      seats: room.members.map(
        (member): RoomSeat => ({
          playerId: member.playerId,
          nickname: member.nickname,
          isAi: member.isAi,
        }),
      ),
      houseRules: { ...room.houseRules },
      you: { playerId: viewer.playerId },
    };
  }

  /** 状态变化后向房间里每位真人下发各自过滤后的快照 */
  function broadcastSnapshot(room: Room): void {
    for (const member of room.members) {
      member.session.send({
        type: "room_snapshot",
        room: buildSnapshot(room, member),
      });
    }
  }

  function handleCreateRoom(
    message: CreateRoomMessage,
    session: Session,
  ): void {
    const resolved = resolveNickname(message.nickname);
    if (!resolved.ok) {
      sendError(session, ERROR_CODES.INVALID_MESSAGE, INVALID_MESSAGE_TEXT);
      return;
    }
    const member: RoomMember = {
      playerId: newPlayerId(),
      nickname: resolved.nickname,
      isAi: false,
      credential: newCredential(),
      session,
    };
    const room: Room = {
      code: newRoomCode(),
      state: "lobby",
      hostPlayerId: member.playerId,
      members: [member],
      houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    };
    rooms.set(room.code, room);
    session.send({ type: "room_joined", credential: member.credential });
    broadcastSnapshot(room);
  }

  return {
    handleMessage(message, session) {
      switch (message.type) {
        case "create_room":
          handleCreateRoom(message, session);
          return;
        // 加入（join_room）在本段下半部分实现；离开、踢人等留给后半
      }
    },
  };
}
