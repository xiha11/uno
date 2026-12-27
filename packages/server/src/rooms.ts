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
  type ReconnectMessage,
  type RemoveSeatMessage,
  type SetHouseRulesMessage,
  createMatch,
  getOpeningEvents,
} from "@uno/shared";
import type { Clock, Session } from "./connection.js";
import type { RandomSource } from "./random.js";
import { scheduleAutoActionIfNeeded } from "./rooms/autoAction.js";
import { resolveNickname } from "./rooms/nickname.js";
import { scheduleWindowTimerIfNeeded } from "./rooms/responseWindow.js";
import { commitAction } from "./rooms/roomMatch.js";
import type { Room, RoomContext, RoomPlayer } from "./rooms/roomTypes.js";
import {
  appendEvents,
  broadcastSnapshot,
  sendError,
} from "./rooms/snapshot.js";
import {
  cancelAutoActionTimers,
  cancelAutoActionTimersForSeat,
  cancelDisconnectTimers,
  cancelDisconnectTimersForSeat,
  guardTimerCallback,
} from "./rooms/timerOps.js";
import { scheduleTurnDeadline } from "./rooms/turnDeadline.js";

// 房间：建房、加入、离开、移除座位、房主转移、断线、空闲过期删除。
// 房间逻辑独立于通路（connection.ts）：createProtocolServer 调用
// createRoomRegistry，把解码后的客户端消息和连接关闭事件交给注册表。

/** 房间空闲多久删除：自创建或最近一次真人操作起算（规格：房间空闲 2 小时自动删除） */
export const ROOM_IDLE_EXPIRE_MS = 2 * 60 * 60 * 1000;

/** AI 和托管断线真人从轮到自己到提交动作的延迟 */
export const AUTO_ACTION_DELAY_MS = 1500;

/** 自动行动失败（回调抛异常或策略返回 null）后的重试延迟：1 秒后重试一次 */
export const AUTO_ACTION_RETRY_DELAY_MS = 1_000;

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
const ROOM_NOT_FOUND_TEXT = "房间码不存在，请检查后重试";
const NOT_HOST_TEXT = "只有房主可以这样做";
const ROOM_EXPIRED_TEXT = "房间因长时间空闲已关闭";
const NOT_IN_LOBBY_TEXT = "只有在大厅里才能这样做";
const NOT_IN_RESULT_TEXT = "只有对局结束后才能再来一局";
const ROOM_IN_MATCH_TEXT = "该房间正在对局，暂时无法加入";
const ALREADY_IN_ROOM_TEXT = "你已经在房间里了，请先离开当前房间";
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
    // 注入函数：rooms.ts 里的本地函数，供 roomMatch 反向调用
    scheduleLobbyGraceTimer,
    afterMatchChange,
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

  /** 解绑只在「这条连接当前绑定的就是本房间」时做，绝不解掉别的房间的绑定 */
  function unbind(room: Room, session: Session): void {
    if (sessionRooms.get(session) === room) {
      sessionRooms.delete(session);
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

  /** 同一连接已在某个房间里时回 already_in_room，绝不覆盖旧绑定 */
  function rejectIfAlreadyInRoom(session: Session): boolean {
    if (sessionRooms.get(session) !== undefined) {
      sendError(session, ERROR_CODES.ALREADY_IN_ROOM, ALREADY_IN_ROOM_TEXT);
      return true;
    }
    return false;
  }

  /** 按连接找房间里的玩家：这条连接绑定的座位 */
  function findPlayerBySession(
    room: Room,
    session: Session,
  ): RoomPlayer | undefined {
    return room.players.find((current) => current.session === session);
  }

  /**
   * 大厅/结算断线：给座位排保留定时器，到期等同主动离开（移出座位，
   * 他是房主则按现有的离开规则转移房主）。重复排时先取消旧的，
   * 保留期从最后一次断线重新起算。
   */
  function scheduleLobbyGraceTimer(room: Room, player: RoomPlayer): void {
    cancelDisconnectTimersForSeat(room, player, "lobby_grace");
    const cancel = clock.setTimeout(() => {
      guardTimerCallback(room, "大厅保留定时器回调", () => {
        // 会话还在说明定时器本应已被取消（重连/移出路径）：兜底不再移出
        if (player.session !== undefined) {
          return;
        }
        // 保留到期是服务器推进，不是真人操作：不重排空闲定时器
        removePlayer(room, player, false);
      });
    }, lobbyDisconnectGraceMs);
    room.disconnectTimers.push({ player, kind: "lobby_grace", cancel });
  }

  /**
   * 对局中断线的是房主：排转移定时器，到期把房主转给加入最早的真人座位
   * （不论那个座位是否在线），不转回。座位本身保留到对局结束，对局不受影响。
   */
  function scheduleHostTransferTimer(room: Room, player: RoomPlayer): void {
    cancelDisconnectTimersForSeat(room, player, "host_transfer");
    const cancel = clock.setTimeout(() => {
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
    }, lobbyDisconnectGraceMs);
    room.disconnectTimers.push({ player, kind: "host_transfer", cancel });
  }

  function deleteRoom(room: Room): void {
    room.cancelIdleTimer();
    cancelAutoActionTimers(room);
    cancelDisconnectTimers(room);
    room.cancelTurnDeadlineTimer();
    room.cancelWindowTimer();
    rooms.delete(room.code);
    for (const player of room.players) {
      if (player.session !== undefined) {
        unbind(room, player.session);
      }
    }
  }

  /** 空闲过期：向仍在房间里的每位真人提示并删除房间（绑定随之解除） */
  function expireRoom(room: Room): void {
    for (const player of room.players) {
      player.session?.send({
        type: "error",
        code: ERROR_CODES.ROOM_EXPIRED,
        message: ROOM_EXPIRED_TEXT,
      });
    }
    deleteRoom(room);
  }

  /**
   * 每次真人操作都重排空闲定时器（建房、加入、离开、被移出、添加 AI、
   * 改房规、开始对局、再来一局、重连、对局中的动作）。「空闲」指 2 小时内
   * 没有任何真人操作：服务器自己推进的对局变化不重排——AI 行动、超时代作、
   * 响应窗口到期结算、自动选色、断线、断线保留到期、房主转移——否则两个
   * 挂机真人被回合计时代作摸牌就能让房间永远不过期，一直占着内存。
   */
  function touchRoom(room: Room): void {
    room.cancelIdleTimer();
    room.cancelIdleTimer = clock.setTimeout(() => {
      // 定时器回调的异常防护：空闲过期失败不允许带崩整个服务器进程
      guardTimerCallback(room, "空闲过期定时器回调", () => expireRoom(room));
    }, ROOM_IDLE_EXPIRE_MS);
  }

  /**
   * 把一位玩家移出房间：座位释放，其余真人收到新快照；
   * 房主离开时房主立即转给加入最早的真人（不转回）；没有真人时删除房间。
   * 移出者与房间的绑定在这里解除，之后其连接可以建房或再加入。
   * byPlayerAction：是不是真人操作（主动离开、房主移出座位）——只有真人
   * 操作重排空闲定时器；断线保留到期走这里时是服务器推进，不重排。
   */
  function removePlayer(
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
      unbind(room, player.session);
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
      deleteRoom(room);
      return;
    }
    if (wasHost) {
      const earliestHuman = room.players.find((current) => !current.isAi);
      if (earliestHuman !== undefined) {
        room.hostPlayerId = earliestHuman.playerId;
      }
    }
    if (byPlayerAction) {
      touchRoom(room);
    }
    broadcastSnapshot(ctx, room);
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
      handleDisconnectDuringMatch(session, room);
      return;
    }
    removePlayer(room, player, true);
  }

  /**
   * 对局中断线：座位保留到对局结束、立即托管（快照 takeover 为 true，轮到
   * 他时按托管自动行动）；断线的是房主时另排转移定时器，60 秒后房主转给
   * 加入最早的真人，座位和对局都不受影响。解除绑定，其余真人收到新快照。
   */
  function handleDisconnectDuringMatch(session: Session, room: Room): void {
    const player = findPlayerBySession(room, session);
    if (player === undefined) {
      return;
    }
    player.session = undefined;
    unbind(room, session);
    if (room.hostPlayerId === player.playerId) {
      scheduleHostTransferTimer(room, player);
    }
    // 断线是服务器侧的状态变化，不是真人操作：不重排空闲定时器
    scheduleAutoActionIfNeeded(ctx, room);
    scheduleTurnDeadline(ctx, room, "keep");
    broadcastSnapshot(ctx, room);
  }

  /**
   * 大厅或结算里断线：座位保留 lobbyDisconnectGraceMs，到期等同主动离开
   * （移出座位，他是房主则按现有的离开规则转移房主）；其余真人收到座位
   * 断线的新快照。绑定解除。
   */
  function handleDisconnectOutsideMatch(session: Session, room: Room): void {
    const player = findPlayerBySession(room, session);
    if (player === undefined) {
      return;
    }
    player.session = undefined;
    unbind(room, session);
    // 断线是服务器侧的状态变化，不是真人操作：不重排空闲定时器
    scheduleLobbyGraceTimer(room, player);
    broadcastSnapshot(ctx, room);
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
      removePlayer(room, target, true);
      return;
    }
    if (target.isAi) {
      // AI 座位直接移除，没有人需要收 kicked
      removePlayer(room, target, true);
      return;
    }
    target.session?.send({ type: "kicked", reason: "removed" });
    removePlayer(room, target, true);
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
    touchRoom(room);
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
    touchRoom(room);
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
    if (rejectIfAlreadyInRoom(session)) {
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
    touchRoom(room);
    session.send({ type: "room_joined", credential: player.credential });
    broadcastSnapshot(ctx, room);
  }

  function handleJoinRoom(message: JoinRoomMessage, session: Session): void {
    if (rejectIfAlreadyInRoom(session)) {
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
    touchRoom(room);
    session.send({ type: "room_joined", credential: player.credential });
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
  function handleReconnect(message: ReconnectMessage, session: Session): void {
    if (rejectIfAlreadyInRoom(session)) {
      return;
    }
    let foundRoom: Room | undefined;
    let foundPlayer: RoomPlayer | undefined;
    for (const room of rooms.values()) {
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
      unbind(room, oldSession);
      oldSession.close();
    }
    player.session = session;
    sessionRooms.set(session, room);
    touchRoom(room);
    // 收回控制权：座位回到真人手里，取消他名下的自动行动定时器和断线定时器
    //（大厅保留、房主转移，如有）；正轮到他且对局在限时阶段时，从重连时刻
    // 起给他这个回合排一个新的 30 秒期限（轮到别人时期限保持原样）
    cancelAutoActionTimersForSeat(room, player);
    cancelDisconnectTimersForSeat(room, player);
    scheduleTurnDeadline(ctx, room, "restart", player);
    session.send({ type: "room_joined", credential: player.credential });
    // 重连的第一份快照不带事件：断线期间积攒的旧事件随重连清掉，界面以
    // 快照为准（其他人照常在这次广播里拿到各自的积压事件）
    player.pendingEvents = [];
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
    touchRoom(room);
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
    touchRoom(room);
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
    touchRoom(room);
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
          handleReconnect(message, session);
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
        handleDisconnectDuringMatch(session, room);
        return;
      }
      // 大厅和结算里断线：座位保留 60 秒，到期等同主动离开
      handleDisconnectOutsideMatch(session, room);
    },
  };
}
