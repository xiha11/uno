import {
  ERROR_CODES,
  type Color,
  type ErrorMessage,
  type HouseRules,
  type MatchEvent,
  type RoomSnapshot,
} from "@uno/shared";
import { realClock, type Clock, type UnoClient } from "./client.js";
import { createClockSync } from "./clockSync.js";
import type { CredentialStorage } from "./storage.js";

// 房间状态与动作：建房、加入、离开、移出座位，凭据保存与大厅快照订阅；
// 以及回合计时（快照的 serverTime/turnDeadline → 时钟同步 → 剩余时间的每秒更新）。
// 建立在 UnoClient 的收发之上；本模块不感知平台，测试用假传输和假存储（见 testing.ts）。

/** 回合剩余时间的通知间隔 */
const TURN_TICK_MS = 1000;

export interface RoomClientOptions {
  /** 底层连接客户端；发送沿用其语义（未连接时丢弃） */
  client: UnoClient;
  /** 平台凭据存储；收到 room_joined 时写入，离开时清除 */
  credentialStorage: CredentialStorage;
  /** 时钟同步与每秒更新用的时钟；默认真实时钟 */
  clock?: Clock;
}

export interface RoomClient {
  /** 建房并成为房主；昵称省略或空白时由服务器生成随机昵称 */
  createRoom(nickname?: string): void;
  /** 凭房间码加入；房间码原样发出，归一化是界面和服务器的职责 */
  joinRoom(roomCode: string, nickname?: string): void;
  /**
   * 请求离开房间；无论连接与否都清除本机凭据和房间状态。
   * 离开后迟到的房间快照（服务器处理 leave_room 前已在途的那份）会被忽略，
   * 不会把已离开的房间放回来；重新建房或加入成功后恢复采纳
   */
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
  /**
   * 叠加：等待摸牌回应阶段出一张 +2/+4 把累计张数转给下一位（叠加房规）；
   * 服务器校验回合、阶段与这张牌能不能接，被拒收到错误（illegal_action）
   */
  stack(cardId: string): void;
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
  /** 报 UNO：自己打出倒数第二张牌后的响应窗口内宣告只剩一张；被拒收到错误 */
  callUno(): void;
  /** 抓 UNO：窗口出牌者没报 UNO 时举报他，使其罚摸两张；targetPlayerId 是窗口出牌者 */
  catchUno(targetPlayerId: string): void;
  /** 选换牌对象：打出 7（7/0 换牌房规）后的等待选择阶段，选出交换手牌的对象 */
  chooseSwapTarget(targetPlayerId: string): void;
  /** 房主设置三条房规（完整带上三条的当前值）；仅大厅可改，被拒收到错误 */
  setHouseRules(houseRules: HouseRules): void;
  /** 已保存的对局事件，按发生顺序；离开或被移出后清空，新对局开始时只保留新对局的 */
  getMatchEvents(): MatchEvent[];
  /**
   * 订阅对局事件：快照附带事件时把累积后的完整列表通知订阅者；
   * 批次里有开局事件（match_started，新对局开始）时通知的是清掉旧对局后的列表
   */
  onMatchEvents(listener: (events: MatchEvent[]) => void): () => void;
  /** 当前房间快照；不在任何房间里时是 undefined */
  getRoom(): RoomSnapshot | undefined;
  /**
   * 最近一份快照的回合截止时间戳（服务器时间，毫秒）；
   * 不计时（大厅、单人加 AI、轮到 AI、响应窗口）或不在房间里时是 null
   */
  getTurnDeadline(): number | null;
  /**
   * 当前回合剩余毫秒数，按时钟同步后的服务器时间换算；
   * 不计时为 null，已到截止时间为 0
   */
  remainingMs(): number | null;
  /**
   * 订阅回合剩余时间的每秒更新：计时时每秒通知一次（通知值是此刻剩余毫秒数，
   * 每次少 1000 左右），快照带的截止时间变化或被清空时也通知一次；
   * 不计时不启动每秒定时器。返回取消订阅函数
   */
  onTurnTick(listener: (remainingMs: number | null) => void): () => void;
  /** 订阅房间状态变化（含离开或被移出时变为 undefined），返回取消订阅函数 */
  onRoomChange(listener: (room: RoomSnapshot | undefined) => void): () => void;
  /** 订阅被房主移出（kicked）；与主动离开区分开，界面据此提示并回首页 */
  onKicked(listener: () => void): () => void;
  /** 订阅房间空闲过期（room_expired）；凭据与房间状态已被清除，界面据此提示并回首页 */
  onRoomExpired(listener: () => void): () => void;
  /**
   * 订阅「重连成功但本地房间状态已被清除」；过渡行为：服务器在断线期间可能已把本玩家
   * 移出房间（断线等同离开），凭据重连落地前，重连成功后一律清本地状态回首页。
   * 主动离开（leaveRoom）后的重连不通知本通道——离开是玩家的明确意图，不是「房间丢失」
   */
  onRoomLost(listener: () => void): () => void;
  /** 订阅服务器拒绝等错误消息（房间码不存在、房间已满等），返回取消订阅函数 */
  onError(listener: (error: ErrorMessage) => void): () => void;
}

export function createRoomClient(options: RoomClientOptions): RoomClient {
  const { client, credentialStorage } = options;
  const clock = options.clock ?? realClock;
  // 时钟同步：快照消息的 serverTime 喂给它，剩余时间用它换算（超时判定在服务器）
  const clockSync = createClockSync({ clock });
  let room: RoomSnapshot | undefined;
  let matchEvents: MatchEvent[] = [];
  let turnDeadline: number | null = null;
  let cancelTurnTick: (() => void) | undefined;
  // 主动离开的闩：离开后到服务器处理 leave_room 之前发出的快照可能迟到，
  // 不能把已离开的房间放回来（见 room_snapshot 处理器）；重新加入时解除
  let detached = false;
  const roomListeners = new Set<(next: RoomSnapshot | undefined) => void>();
  const matchEventListeners = new Set<(events: MatchEvent[]) => void>();
  const errorListeners = new Set<(error: ErrorMessage) => void>();
  const kickedListeners = new Set<() => void>();
  const expiredListeners = new Set<() => void>();
  const roomLostListeners = new Set<() => void>();
  const turnListeners = new Set<(remainingMs: number | null) => void>();

  function notifyRoom(next: RoomSnapshot | undefined): void {
    for (const listener of roomListeners) {
      listener(next);
    }
  }

  function remainingTurnMs(): number | null {
    return clockSync.remainingMs(turnDeadline);
  }

  function notifyTurn(): void {
    const remaining = remainingTurnMs();
    for (const listener of turnListeners) {
      listener(remaining);
    }
  }

  function stopTurnTimer(): void {
    cancelTurnTick?.();
    cancelTurnTick = undefined;
  }

  // 计时中的每秒更新：到点通知订阅者再排下一个 1 秒；清空后不再排
  function startTurnTimerIfNeeded(): void {
    if (turnDeadline === null || cancelTurnTick !== undefined) {
      return;
    }
    cancelTurnTick = clock.setTimeout(() => {
      cancelTurnTick = undefined;
      if (turnDeadline === null) {
        return;
      }
      notifyTurn();
      startTurnTimerIfNeeded();
    }, TURN_TICK_MS);
  }

  // 清掉回合期限并停止每秒更新（离开、被移出、快照改为不计时）；原本在计时才通知
  function clearTurn(): void {
    const hadDeadline = turnDeadline !== null;
    turnDeadline = null;
    stopTurnTimer();
    if (hadDeadline) {
      notifyTurn();
    }
  }

  // 房间终结类通知的共用清理：凭据失效、快照清空并通知（快照原本就为空时不重复通知），
  // 对局事件一并作废（界面随房间状态消失，不需要单独通知事件订阅者）
  function forgetRoom(): void {
    credentialStorage.clear();
    matchEvents = [];
    clearTurn();
    if (room !== undefined) {
      room = undefined;
      notifyRoom(undefined);
    }
  }

  client.onMessageType("room_joined", (message) => {
    // 凭据只发给本人，保存到平台存储供后续重连任务使用；
    // 建房/加入成功也解除离开闩，之后到达的快照照常采纳
    detached = false;
    credentialStorage.write(message.credential);
  });

  client.onMessageType("room_snapshot", (message) => {
    // 主动离开后服务器按「断线离场」处理，处理 leave_room 前发出的最后一份
    // 快照可能迟到：忽略它，不把已离开的房间放回来（否则之后一次普通的
    // 断线重连会被误判成「重连后房间丢失」，界面误报「你已不在房间中」）
    if (detached) {
      return;
    }
    // 时间字段在消息上、不在 room 里：serverTime 校准时钟，turnDeadline 存起来
    // 供剩余时间换算；计时中起每秒更新，清空（轮到 AI、大厅、对局结束）即停
    if (message.serverTime !== undefined) {
      clockSync.onServerTime(message.serverTime);
    }
    turnDeadline = message.turnDeadline ?? null;
    if (turnDeadline === null) {
      stopTurnTimer();
    } else {
      startTurnTimerIfNeeded();
    }
    notifyTurn();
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
      // 立刻挂上离开闩：之后到达的（在途）快照一律忽略，见 room_snapshot 处理器
      detached = true;
      credentialStorage.clear();
      matchEvents = [];
      clearTurn();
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
    stack(cardId) {
      client.send({ type: "stack", cardId });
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
    callUno() {
      client.send({ type: "call_uno" });
    },
    catchUno(targetPlayerId) {
      client.send({ type: "catch_uno", targetPlayerId });
    },
    chooseSwapTarget(targetPlayerId) {
      client.send({ type: "choose_swap_target", targetPlayerId });
    },
    setHouseRules(houseRules) {
      client.send({ type: "set_house_rules", houseRules });
    },
    getMatchEvents: () => [...matchEvents],
    onMatchEvents(listener) {
      matchEventListeners.add(listener);
      return () => {
        matchEventListeners.delete(listener);
      };
    },
    getRoom: () => room,
    getTurnDeadline: () => turnDeadline,
    remainingMs: remainingTurnMs,
    onTurnTick(listener) {
      turnListeners.add(listener);
      return () => {
        turnListeners.delete(listener);
      };
    },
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
