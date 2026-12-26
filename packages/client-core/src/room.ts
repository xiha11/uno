import {
  ERROR_CODES,
  type Color,
  type ErrorMessage,
  type MatchEvent,
  type RoomSnapshot,
} from "@uno/shared";
import type { UnoClient } from "./client.js";
import type { CredentialStorage } from "./storage.js";

// 房间状态与动作：建房、加入、离开、移出座位，凭据保存与大厅快照订阅。
// 建立在 UnoClient 的收发之上；本模块不感知平台，测试用假传输和假存储（见 testing.ts）。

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
  /** 房主移出一个座位（对真人是移出房间）；服务器校验房主身份，非房主收到错误 */
  removeSeat(playerId: string): void;
  /** 房主往房间里添加一个 AI 座位；服务器校验房主、大厅与空位，被拒收到错误 */
  addAi(): void;
  /** 房主开始对局；服务器校验房主、大厅状态与人数，被拒收到错误 */
  startMatch(): void;
  /** 房主在结算时发起再来一局；服务器校验房主与结算状态，被拒收到错误 */
  rematch(): void;
  /** 出一张手牌；服务器校验回合与合法性，被拒收到错误（illegal_action） */
  play(cardId: string): void;
  /** 摸一张牌；摸到能出的牌后服务器进入「等待出摸到的牌」阶段 */
  draw(): void;
  /** 打出刚摸到的那张牌；cardId 不是刚摸到的那张会被拒 */
  playDrawn(cardId: string): void;
  /** 保留刚摸到的那张牌，回合交给下一位 */
  keepDrawn(): void;
  /** 万能牌/+4 落地后选当前颜色；服务器校验阶段与颜色，被拒收到错误 */
  chooseColor(color: Color): void;
  /** 接受被 +4 指到的摸牌；服务器校验阶段，被拒收到错误 */
  acceptDraw(): void;
  /** 质疑刚才的 +4；只在等待摸牌回应的第一个动作有效，被拒收到错误 */
  challenge(): void;
  /** 已保存的对局事件，按发生顺序；离开或被移出后清空，新对局开始时只保留新对局的 */
  getMatchEvents(): MatchEvent[];
  /**
   * 订阅对局事件：快照附带事件时把累积后的完整列表通知订阅者；
   * 批次里有开局事件（match_started，新对局开始）时通知的是清掉旧对局后的列表
   */
  onMatchEvents(listener: (events: MatchEvent[]) => void): () => void;
  /** 当前房间快照；不在任何房间里时是 undefined */
  getRoom(): RoomSnapshot | undefined;
  /** 订阅房间状态变化（含离开或被移出时变为 undefined），返回取消订阅函数 */
  onRoomChange(listener: (room: RoomSnapshot | undefined) => void): () => void;
  /** 订阅被房主移出（kicked）；与主动离开区分开，界面据此提示并回首页 */
  onKicked(listener: () => void): () => void;
  /** 订阅房间空闲过期（room_expired）；凭据与房间状态已被清除，界面据此提示并回首页 */
  onRoomExpired(listener: () => void): () => void;
  /**
   * 订阅「重连成功但本地房间状态已被清除」；过渡行为：服务器在断线期间可能已把本玩家
   * 移出房间（断线等同离开），凭据重连落地前，重连成功后一律清本地状态回首页
   */
  onRoomLost(listener: () => void): () => void;
  /** 订阅服务器拒绝等错误消息（房间码不存在、房间已满等），返回取消订阅函数 */
  onError(listener: (error: ErrorMessage) => void): () => void;
}

export function createRoomClient(options: RoomClientOptions): RoomClient {
  const { client, credentialStorage } = options;
  let room: RoomSnapshot | undefined;
  let matchEvents: MatchEvent[] = [];
  const roomListeners = new Set<(next: RoomSnapshot | undefined) => void>();
  const matchEventListeners = new Set<(events: MatchEvent[]) => void>();
  const errorListeners = new Set<(error: ErrorMessage) => void>();
  const kickedListeners = new Set<() => void>();
  const expiredListeners = new Set<() => void>();
  const roomLostListeners = new Set<() => void>();

  function notifyRoom(next: RoomSnapshot | undefined): void {
    for (const listener of roomListeners) {
      listener(next);
    }
  }

  // 房间终结类通知的共用清理：凭据失效、快照清空并通知（快照原本就为空时不重复通知），
  // 对局事件一并作废（界面随房间状态消失，不需要单独通知事件订阅者）
  function forgetRoom(): void {
    credentialStorage.clear();
    matchEvents = [];
    if (room !== undefined) {
      room = undefined;
      notifyRoom(undefined);
    }
  }

  client.onMessageType("room_joined", (message) => {
    // 凭据只发给本人，保存到平台存储供后续重连任务使用
    credentialStorage.write(message.credential);
  });

  client.onMessageType("room_snapshot", (message) => {
    room = message.room;
    notifyRoom(room);
    // 快照附带的对局事件存下来（每次只有自上次快照以来的新事件，这里累积成完整列表）；
    // 批次里有开局事件说明新对局开始，旧对局的事件作废
    const batch = message.events;
    if (batch === undefined || batch.length === 0) {
      return;
    }
    matchEvents = batch.some((event) => event.type === "match_started")
      ? [...batch]
      : [...matchEvents, ...batch];
    const saved = [...matchEvents];
    for (const listener of matchEventListeners) {
      listener(saved);
    }
  });

  client.onMessageType("error", (message) => {
    // 房间空闲过期不是请求被拒，是房间终结通知：单独处理，不进通用错误通道
    if (message.code === ERROR_CODES.ROOM_EXPIRED) {
      forgetRoom();
      for (const listener of expiredListeners) {
        listener();
      }
      return;
    }
    for (const listener of errorListeners) {
      listener(message);
    }
  });

  client.onMessageType("kicked", () => {
    // 被移出后凭据失效：清掉，之后可以凭房间码再次加入
    forgetRoom();
    for (const listener of kickedListeners) {
      listener();
    }
  });

  client.onReconnected(() => {
    // 断线重连后服务器端的座位已随断线离开（凭据重连是后续任务）：
    // 手里还有房间状态就清掉并通知界面回首页；首次连接时本来就没有房间状态
    if (room === undefined) {
      return;
    }
    forgetRoom();
    for (const listener of roomLostListeners) {
      listener();
    }
  });

  return {
    createRoom(nickname) {
      client.send(
        nickname === undefined
          ? { type: "create_room" }
          : { type: "create_room", nickname },
      );
    },
    joinRoom(roomCode, nickname) {
      client.send(
        nickname === undefined
          ? { type: "join_room", roomCode }
          : { type: "join_room", roomCode, nickname },
      );
    },
    leaveRoom() {
      client.send({ type: "leave_room" });
      credentialStorage.clear();
      matchEvents = [];
      // 未连接时 send 已丢弃消息，但本地状态照清：离开是玩家的明确意图
      if (room !== undefined) {
        room = undefined;
        notifyRoom(undefined);
      }
    },
    removeSeat(playerId) {
      client.send({ type: "remove_seat", playerId });
    },
    addAi() {
      client.send({ type: "add_ai" });
    },
    startMatch() {
      client.send({ type: "start_match" });
    },
    rematch() {
      client.send({ type: "rematch" });
    },
    play(cardId) {
      client.send({ type: "play", cardId });
    },
    draw() {
      client.send({ type: "draw" });
    },
    playDrawn(cardId) {
      client.send({ type: "play_drawn", cardId });
    },
    keepDrawn() {
      client.send({ type: "keep_drawn" });
    },
    chooseColor(color) {
      client.send({ type: "choose_color", color });
    },
    acceptDraw() {
      client.send({ type: "accept_draw" });
    },
    challenge() {
      client.send({ type: "challenge" });
    },
    getMatchEvents: () => [...matchEvents],
    onMatchEvents(listener) {
      matchEventListeners.add(listener);
      return () => {
        matchEventListeners.delete(listener);
      };
    },
    getRoom: () => room,
    onRoomChange(listener) {
      roomListeners.add(listener);
      return () => {
        roomListeners.delete(listener);
      };
    },
    onKicked(listener) {
      kickedListeners.add(listener);
      return () => {
        kickedListeners.delete(listener);
      };
    },
    onRoomExpired(listener) {
      expiredListeners.add(listener);
      return () => {
        expiredListeners.delete(listener);
      };
    },
    onRoomLost(listener) {
      roomLostListeners.add(listener);
      return () => {
        roomLostListeners.delete(listener);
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
