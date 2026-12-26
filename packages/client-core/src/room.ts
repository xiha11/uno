import type {
  ClientMessage,
  ErrorMessage,
  RoomSnapshot,
} from "@uno/shared";
import type { UnoClient } from "./client.js";
import type { CredentialStorage } from "./storage.js";

// 房间状态与动作：建房、加入、离开，凭据保存与大厅快照订阅。
// 建立在 UnoClient 的收发之上；本模块不感知平台，测试用假传输和假存储（见 testing.ts）。

/**
 * 离开房间的消息。
 * shared 的协议表要到「#5 后端 b」才补上这个类型（两段并行开发），
 * 先在本包按最终线上形状声明；后端落地后应改为从 @uno/shared 导入并删除本声明。
 */
export interface LeaveRoomMessage {
  type: "leave_room";
}

export interface RoomClientOptions {
  /** 底层连接客户端；发送沿用其语义（未连接时丢弃） */
  client: UnoClient;
  /** 平台凭据存储；收到 room_joined 时写入，离开时清除 */
  credentialStorage: CredentialStorage;
}

export interface RoomClient {
  /** 建房并成为房主；昵称省略或空白时由服务器生成随机昵称 */
  createRoom(nickname?: string): void;
  /** 凭房间码加入；房间码原样发出，归一化是界面和服务器的职责 */
  joinRoom(roomCode: string, nickname?: string): void;
  /** 请求离开房间；无论连接与否都清除本机凭据和房间状态 */
  leaveRoom(): void;
  /** 当前房间快照；不在任何房间里时是 undefined */
  getRoom(): RoomSnapshot | undefined;
  /** 订阅房间状态变化（含离开时变为 undefined），返回取消订阅函数 */
  onRoomChange(listener: (room: RoomSnapshot | undefined) => void): () => void;
  /** 订阅服务器拒绝等错误消息（房间码不存在、房间已满等），返回取消订阅函数 */
  onError(listener: (error: ErrorMessage) => void): () => void;
}

export function createRoomClient(options: RoomClientOptions): RoomClient {
  const { client, credentialStorage } = options;
  let room: RoomSnapshot | undefined;
  const roomListeners = new Set<(next: RoomSnapshot | undefined) => void>();
  const errorListeners = new Set<(error: ErrorMessage) => void>();

  function notifyRoom(next: RoomSnapshot | undefined): void {
    for (const listener of roomListeners) {
      listener(next);
    }
  }

  client.onMessageType("room_joined", (message) => {
    // 凭据只发给本人，保存到平台存储供后续重连任务使用
    credentialStorage.write(message.credential);
  });

  client.onMessageType("room_snapshot", (message) => {
    room = message.room;
    notifyRoom(room);
  });

  client.onMessageType("error", (message) => {
    for (const listener of errorListeners) {
      listener(message);
    }
  });

  function send(message: ClientMessage | LeaveRoomMessage): void {
    client.send(message);
  }

  return {
    createRoom(nickname) {
      send(
        nickname === undefined
          ? { type: "create_room" }
          : { type: "create_room", nickname },
      );
    },
    joinRoom(roomCode, nickname) {
      send(
        nickname === undefined
          ? { type: "join_room", roomCode }
          : { type: "join_room", roomCode, nickname },
      );
    },
    leaveRoom() {
      send({ type: "leave_room" });
      credentialStorage.clear();
      // 未连接时 send 已丢弃消息，但本地状态照清：离开是玩家的明确意图
      if (room !== undefined) {
        room = undefined;
        notifyRoom(undefined);
      }
    },
    getRoom: () => room,
    onRoomChange(listener) {
      roomListeners.add(listener);
      return () => {
        roomListeners.delete(listener);
      };
    },
    onError(listener) {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
  };
}
