import {
  ERROR_CODES,
  MAX_PLAYERS,
  NOT_ENOUGH_PLAYERS_TEXT,
  ROOM_CODE_CHARSET,
  ROOM_CODE_LENGTH,
  ROOM_FULL_TEXT,
  type ClientMessage,
  type CreateRoomMessage,
  type IllegalActionReason,
  type JoinRoomMessage,
  type MatchAction,
  type RemoveSeatMessage,
  type SetHouseRulesMessage,
  createMatch,
  getOpeningEvents,
} from "@uno/shared";
import type { Clock, Session } from "./connection.js";
import type { RandomSource } from "./random.js";
import { scheduleAutoActionIfNeeded } from "./rooms/autoAction.js";
import {
  findPlayerBySession,
  rejectIfAlreadyInRoom,
  removePlayer,
  touchRoom,
} from "./rooms/lifecycle.js";
import { resolveNickname } from "./rooms/nickname.js";
import {
  handleDisconnectDuringMatch,
  handleDisconnectOutsideMatch,
  handleReconnect,
} from "./rooms/presence.js";
import { scheduleWindowTimerIfNeeded } from "./rooms/responseWindow.js";
import { commitAction } from "./rooms/roomMatch.js";
import {
  ROOM_NOT_FOUND_TEXT,
  type Room,
  type RoomContext,
  type RoomPlayer,
} from "./rooms/roomTypes.js";
import {
  appendEvents,
  broadcastSnapshot,
  sendError,
} from "./rooms/snapshot.js";
import {
  cancelAutoActionTimers,
  cancelDisconnectTimers,
} from "./rooms/timerOps.js";
import { scheduleTurnDeadline } from "./rooms/turnDeadline.js";

// 房间：建房、加入、离开、移除座位、房主转移、断线、空闲过期删除。
// 房间逻辑独立于通路（connection.ts）：createProtocolServer 调用
// createRoomRegistry，把解码后的客户端消息和连接关闭事件交给注册表。
// rooms.ts 是组合根：装配 RoomContext、保留建房加入等消息处理和入口分发；
// 定时器、对局、断线、生命周期等已拆到 rooms/ 目录的子模块。

// 空闲过期的时长定义在 rooms/lifecycle.ts（touchRoom 用它排定时器）；
// rooms-hardening.test.ts 直接从这里导入，保持再导出。
export { ROOM_IDLE_EXPIRE_MS } from "./rooms/lifecycle.js";

/** AI 和托管断线真人从轮到自己到提交动作的延迟 */
export const AUTO_ACTION_DELAY_MS = 1500;

/** AI 和托管断线真人报 UNO 的延迟：立刻提交 */
export const AI_CALL_UNO_DELAY_MS = 0;

/** AI 和托管断线真人抓 UNO 的时间点：响应窗口打开之后第 2000 毫秒 */
export const AI_CATCH_UNO_AT_MS = 2_000;

/** AI 和托管断线真人跳牌延迟的下界：窗口打开后 0.6 秒 */
export const AI_JUMP_IN_MIN_DELAY_MS = 600;

/** AI 和托管断线真人跳牌延迟的上界（不含）：窗口打开后 1.6 秒 */
export const AI_JUMP_IN_MAX_DELAY_MS = 1_600;

/**
 * 回合计时的期限时长：轮到在线真人时开始一个期限，覆盖他这个回合里的
 * 所有阶段（等待出牌、等待出摸到的牌、等待选择、等待摸牌回应）；
 * 不因阶段切换重新计时，轮到的玩家变了才开始新的期限。
 */
export const TURN_TIMER_MS = 30_000;

/**
 * 大厅和结算里断线的座位保留多久：到期等同主动离开（移出座位，房主按
 * 离开规则转移）。对局中断线房主的转移时限也用这一个值。
 */
export const LOBBY_DISCONNECT_GRACE_MS = 60_000;

/** 响应窗口的时长：有 UNO 要报（responseWindow.unoPending）时 3 秒 */
export const UNO_PENDING_WINDOW_TIMEOUT_MS = 3_000;

/** 响应窗口的时长：跳牌窗口（没有 UNO 要报）2 秒 */
export const JUMP_IN_WINDOW_TIMEOUT_MS = 2_000;

/** 凭据：32 个十六进制字符，128 位随机性，不可猜测 */
const CREDENTIAL_LENGTH = 32;
const CREDENTIAL_CHARSET = "0123456789abcdef";

/** 非法消息的固定文案；通路层（connection.ts、ws.ts）的解码兜底也用它 */
export const INVALID_MESSAGE_TEXT = "消息格式不正确，已被拒绝";
const NOT_HOST_TEXT = "只有房主可以这样做";
const NOT_IN_LOBBY_TEXT = "只有在大厅里才能这样做";
const NOT_IN_RESULT_TEXT = "只有对局结束后才能再来一局";
const ROOM_IN_MATCH_TEXT = "该房间正在对局，暂时无法加入";
/** 动作被拒的原因文案；reason 是规则引擎给出的，服务器不重新判断 */
const ILLEGAL_ACTION_TEXTS: Record<IllegalActionReason, string> = {
  not_your_turn: "还没轮到你",
  wrong_phase: "现在不能这样操作",
  illegal_card: "这张牌现在不能出",
  unknown_card: "没有这张牌",
};
/** 对局的随机种子取值空间：uint32，与规则引擎的种子归一化一致 */
const MATCH_SEED_EXCLUSIVE = 2 ** 32;

export interface RoomRegistry {
  /** 处理房间里可用的客户端消息；heartbeat 由通路层处理，不进这里 */
  handleMessage(message: ClientMessage, session: Session): void;
  /** 连接关闭：对局中断线立即托管；大厅和结算里断线座位保留 60 秒 */
  handleClose(session: Session): void;
}

export interface RoomRegistryOptions {
  random: RandomSource;
  clock: Clock;
  /** 自动行动延迟（等待出牌等非窗口动作）；不传用 AUTO_ACTION_DELAY_MS */
  autoActionDelayMs?: number;
  /** AI 报 UNO 的延迟；不传用 AI_CALL_UNO_DELAY_MS */
  aiCallUnoDelayMs?: number;
  /** AI 抓 UNO 的时间点（窗口打开后第几毫秒）；不传用 AI_CATCH_UNO_AT_MS */
  aiCatchUnoAtMs?: number;
  /** AI 跳牌延迟的下界；不传用 AI_JUMP_IN_MIN_DELAY_MS */
  aiJumpInMinDelayMs?: number;
  /** AI 跳牌延迟的上界（不含）；不传用 AI_JUMP_IN_MAX_DELAY_MS */
  aiJumpInMaxDelayMs?: number;
  /** 回合计时的期限时长；不传用 TURN_TIMER_MS */
  turnTimerMs?: number;
  /**
   * 大厅和结算断线座位的保留时长（对局中断线房主的转移时限同用这一个）；
   * 不传用 LOBBY_DISCONNECT_GRACE_MS
   */
  lobbyDisconnectGraceMs?: number;
  /** 响应窗口（有 UNO 要报）的时长；不传用 UNO_PENDING_WINDOW_TIMEOUT_MS */
  unoPendingWindowTimeoutMs?: number;
  /** 跳牌窗口（没有 UNO 要报）的时长；不传用 JUMP_IN_WINDOW_TIMEOUT_MS */
  jumpInWindowTimeoutMs?: number;
  /**
   * 自动行动（AI 座位、托管断线真人）的策略动作被规则引擎拒绝时的回调；
   * 策略只从合法动作里挑，这不应该发生。默认回调打 console.error（生产
   * 环境不该悄无声息），测试注入它来断言或让它抛异常。
   */
  onAutoActionRejected?: (
    playerId: string,
    action: MatchAction,
    reason: IllegalActionReason,
  ) => void;
}

export function createRoomRegistry(options: RoomRegistryOptions): RoomRegistry {
  const { random, clock } = options;
  const autoActionDelayMs = options.autoActionDelayMs ?? AUTO_ACTION_DELAY_MS;
  const aiCallUnoDelayMs = options.aiCallUnoDelayMs ?? AI_CALL_UNO_DELAY_MS;
  const aiCatchUnoAtMs = options.aiCatchUnoAtMs ?? AI_CATCH_UNO_AT_MS;
  const aiJumpInMinDelayMs =
    options.aiJumpInMinDelayMs ?? AI_JUMP_IN_MIN_DELAY_MS;
  const aiJumpInMaxDelayMs =
    options.aiJumpInMaxDelayMs ?? AI_JUMP_IN_MAX_DELAY_MS;
  const turnTimerMs = options.turnTimerMs ?? TURN_TIMER_MS;
  const lobbyDisconnectGraceMs =
    options.lobbyDisconnectGraceMs ?? LOBBY_DISCONNECT_GRACE_MS;
  const unoPendingWindowTimeoutMs =
    options.unoPendingWindowTimeoutMs ?? UNO_PENDING_WINDOW_TIMEOUT_MS;
  const jumpInWindowTimeoutMs =
    options.jumpInWindowTimeoutMs ?? JUMP_IN_WINDOW_TIMEOUT_MS;
  const onAutoActionRejected =
    options.onAutoActionRejected ??
    ((playerId, action, reason) => {
      console.error(
        `[uno-server] 自动行动被规则引擎拒绝：玩家 ${playerId}，动作 ${JSON.stringify(action)}，原因 ${reason}`,
      );
    });
  const rooms = new Map<string, Room>();
  /** 连接与房间的反查：一条连接同一时间至多在一个房间里 */
  const sessionRooms = new Map<Session, Room>();
  let nextPlayerNumber = 0;

  // 拆分后各子模块的第一个参数：注册表级共享状态，见 roomTypes.ts。
  // 之后从 rooms.ts 往子模块搬函数时，往这里追加注入函数字段。
  const ctx: RoomContext = {
    rooms,
    sessionRooms,
    random,
    clock,
    newPlayerId,
    autoActionDelayMs,
    aiCallUnoDelayMs,
    aiCatchUnoAtMs,
    aiJumpInMinDelayMs,
    aiJumpInMaxDelayMs,
    turnTimerMs,
    lobbyDisconnectGraceMs,
    unoPendingWindowTimeoutMs,
    jumpInWindowTimeoutMs,
    onAutoActionRejected,
    // 注入函数：afterMatchChange 是 rooms.ts 里的本地组合，供 roomMatch
    // 反向调用；自动行动与回合期限的重排实现在子模块，经这里注入给
    // presence 的断线/重连路径（它们依赖 roomMatch，roomMatch 依赖
    // presence 的断线保留，直接 import 会成环）
    afterMatchChange,
    scheduleAutoActionIfNeeded: (room) => scheduleAutoActionIfNeeded(ctx, room),
    scheduleTurnDeadline: (room, policy, player) =>
      scheduleTurnDeadline(ctx, room, policy, player),
  };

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

  /**
   * 房主校验：连接不在任何房间里，或不是当前房主的连接时回 not_host。
   * 通过时返回房间；失败时已回过错误，调用点直接返回即可。
   */
  function requireHostRoom(session: Session): Room | undefined {
    const room = sessionRooms.get(session);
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
  function requireLobby(room: Room, session: Session): boolean {
    if (room.state !== "lobby") {
      sendError(session, ERROR_CODES.NOT_IN_LOBBY, NOT_IN_LOBBY_TEXT);
      return false;
    }
    return true;
  }

  function handleLeaveRoom(session: Session): void {
    const room = sessionRooms.get(session);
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

  function handleRemoveSeat(
    message: RemoveSeatMessage,
    session: Session,
  ): void {
    const room = requireHostRoom(session);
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
  function handleAddAi(session: Session): void {
    const room = requireHostRoom(session);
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
      playerId: newPlayerId(),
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
  function handleSetHouseRules(
    message: SetHouseRulesMessage,
    session: Session,
  ): void {
    const room = requireHostRoom(session);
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

  function handleCreateRoom(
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
      playerId: newPlayerId(),
      nickname: resolved.nickname,
      isAi: false,
      credential: newCredential(),
      session,
      pendingEvents: [],
    };
    const room: Room = {
      code: newRoomCode(),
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
    rooms.set(room.code, room);
    sessionRooms.set(session, room);
    touchRoom(ctx, room);
    session.send({ type: "room_joined", credential: player.credential });
    broadcastSnapshot(ctx, room);
  }

  function handleJoinRoom(message: JoinRoomMessage, session: Session): void {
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
    const room = rooms.get(code);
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
      playerId: newPlayerId(),
      nickname: resolved.nickname,
      isAi: false,
      credential: newCredential(),
      session,
      pendingEvents: [],
    };
    room.players.push(player);
    sessionRooms.set(session, room);
    touchRoom(ctx, room);
    session.send({ type: "room_joined", credential: player.credential });
    broadcastSnapshot(ctx, room);
  }

  /**
   * 每次对局状态变化落账之后的重排：响应窗口、自动行动、回合期限，
   * 经 ctx.afterMatchChange 注入给 roomMatch。开局（handleStartMatch）的
   * 重排序列和这里不一样（先清窗口和断线定时器），不共用。
   */
  function afterMatchChange(room: Room): void {
    scheduleWindowTimerIfNeeded(ctx, room);
    scheduleAutoActionIfNeeded(ctx, room);
    scheduleTurnDeadline(ctx, room, "new_turn");
  }

  /** 真人的对局动作：从连接反查房间，成功广播新快照，失败只回发给发信人 */
  function handleMatchAction(session: Session, action: MatchAction): void {
    const room = sessionRooms.get(session);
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
  function handleRematch(session: Session): void {
    const room = requireHostRoom(session);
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
  function handleStartMatch(session: Session): void {
    const room = requireHostRoom(session);
    if (room === undefined) {
      return;
    }
    if (!requireLobby(room, session)) {
      return;
    }
    if (room.players.length < 2) {
      sendError(
        session,
        ERROR_CODES.NOT_ENOUGH_PLAYERS,
        NOT_ENOUGH_PLAYERS_TEXT,
      );
      return;
    }
    const match = createMatch({
      seed: random.nextInt(MATCH_SEED_EXCLUSIVE),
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

  return {
    handleMessage(message, session) {
      switch (message.type) {
        case "create_room":
          handleCreateRoom(message, session);
          return;
        case "join_room":
          handleJoinRoom(message, session);
          return;
        case "reconnect":
          handleReconnect(ctx, message, session);
          return;
        case "leave_room":
          handleLeaveRoom(session);
          return;
        case "remove_seat":
          handleRemoveSeat(message, session);
          return;
        case "add_ai":
          handleAddAi(session);
          return;
        case "start_match":
          handleStartMatch(session);
          return;
        case "rematch":
          handleRematch(session);
          return;
        case "set_house_rules":
          handleSetHouseRules(message, session);
          return;
        case "play":
        case "draw":
        case "play_drawn":
        case "keep_drawn":
        case "choose_color":
        case "accept_draw":
        case "challenge":
        case "call_uno":
        case "catch_uno":
        case "choose_swap_target":
        case "stack":
          handleMatchAction(session, message);
          return;
      }
    },
    handleClose(session) {
      const room = sessionRooms.get(session);
      if (room === undefined) {
        return;
      }
      if (room.state === "match") {
        // 对局中断线：立即托管，座位保留到对局结束
        handleDisconnectDuringMatch(ctx, session, room);
        return;
      }
      // 大厅和结算里断线：座位保留 60 秒，到期等同主动离开
      handleDisconnectOutsideMatch(ctx, session, room);
    },
  };
}
