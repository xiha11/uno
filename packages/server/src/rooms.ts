import {
  ERROR_CODES,
  type ClientMessage,
  type CreateRoomMessage,
  type ErrorMessageCode,
  type HouseRules,
  type IllegalActionReason,
  type JoinRoomMessage,
  type Match,
  type MatchAction,
  type MatchEvent,
  type MatchResult,
  type MatchView,
  type RemoveSeatMessage,
  type RoomSeat,
  type RoomSnapshot,
  type RoomSnapshotMessage,
  type RoomState,
  type SetHouseRulesMessage,
  createMatch,
  expireResponseWindow,
  getOpeningEvents,
  getView,
  pickAutoColor,
  pickAutoSwapTarget,
  submitAction,
} from "@uno/shared";
import { chooseAiAction } from "./ai.js";
import type { Clock, Session } from "./connection.js";
import type { RandomSource } from "./random.js";

// 房间：建房、加入、离开、移除座位、房主转移、断线、空闲过期删除。
// 房间逻辑独立于通路（connection.ts）；接入点见 notes/handoff.md。

/** 房间空闲多久删除：自创建或最近一次状态变化起算 */
export const ROOM_IDLE_EXPIRE_MS = 2 * 60 * 60 * 1000;

/** AI 和托管断线真人从轮到自己到提交动作的延迟 */
export const AUTO_ACTION_DELAY_MS = 1500;

/**
 * 回合计时的期限时长：轮到在线真人时开始一个期限，覆盖他这个回合里的
 * 所有阶段（等待出牌、等待出摸到的牌、等待选择、等待摸牌回应）；
 * 不因阶段切换重新计时，轮到的玩家变了才开始新的期限。
 */
export const TURN_TIMEOUT_MS = 30_000;

/** 响应窗口的时长：UNO 窗口（responseWindow.unoPending，有 UNO 要报）3 秒 */
export const UNO_WINDOW_TIMEOUT_MS = 3_000;

/** 响应窗口的时长：跳牌窗口（没有 UNO 要报）2 秒 */
export const JUMP_IN_WINDOW_TIMEOUT_MS = 2_000;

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
const ROOM_NOT_FOUND_TEXT = "房间码不存在，请检查后重试";
const ROOM_FULL_TEXT = "房间已满（最多 8 个座位）";
const NOT_HOST_TEXT = "只有房主可以这样做";
const ROOM_EXPIRED_TEXT = "房间因长时间空闲已关闭";
const NOT_IN_LOBBY_TEXT = "只有在大厅里才能这样做";
const NOT_IN_RESULT_TEXT = "只有对局结束后才能再来一局";
const NOT_ENOUGH_PLAYERS_TEXT = "至少需要 2 名玩家才能开始";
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
const MATCH_SEAT_SEED_EXCLUSIVE = 2 ** 32;

interface RoomMember {
  playerId: string;
  nickname: string;
  isAi: boolean;
  /** 匿名重连凭据；只发给本人，绝不出现在其他真人的消息里；AI 没有凭据 */
  credential: string;
  /** 真人当前绑定的连接；AI 没有连接。对局中断线时置回 undefined（座位保留） */
  session?: Session;
  /** 自上次给这位成员发快照以来积攒的对局事件；断线真人的队列一直累积到重连 */
  pendingEvents: MatchEvent[];
}

interface Room {
  code: string;
  state: RoomState;
  hostPlayerId: string;
  /** 座位按加入顺序排列 */
  members: RoomMember[];
  houseRules: HouseRules;
  /** AI 昵称序号：房间级计数器，只增不减，保证同一房间里 AI 不重名 */
  nextAiNumber: number;
  /** 进行中的对局；房间状态是 "match" 或 "result" 时存在，成员与开局时的座位一一对应 */
  match?: Match;
  /** 空闲过期定时器的取消函数；每次状态变化重排 */
  cancelIdleTimer: () => void;
  /** 自动行动定时器的取消函数；同一时间至多一个，每次状态变化先取消再重排 */
  cancelAutoActionTimer: () => void;
  /** 回合期限定时器的取消函数；同一时间至多一个，先取消再重排 */
  cancelTurnDeadlineTimer: () => void;
  /** 响应窗口定时器的取消函数；同一时间至多一个，窗口开合时先取消再按需重排 */
  cancelWindowTimer: () => void;
  /**
   * 当前回合的期限：轮到的玩家、绝对截止时间（服务器时间）、是否已因到期
   * 代为行动过。同一回合内阶段切换不重置；代作过一次后本回合不再计时。
   * 不计时的时候是 undefined。
   */
  turnDeadline?: {
    playerId: string;
    at: number;
    actedOnTimeout: boolean;
  };
}

export interface RoomRegistry {
  /** 处理房间里可用的客户端消息；heartbeat 由通路层处理，不进这里 */
  handleMessage(message: ClientMessage, session: Session): void;
  /** 连接关闭：等同主动离开。断线保留座位（大厅 60 秒）等后续任务改这里 */
  handleClose(session: Session): void;
}

export interface RoomRegistryOptions {
  random: RandomSource;
  clock: Clock;
  /** 自动行动延迟；不传用 AUTO_ACTION_DELAY_MS */
  autoActionDelayMs?: number;
  /** 回合计时的期限时长；不传用 TURN_TIMEOUT_MS */
  turnTimeoutMs?: number;
  /** UNO 窗口（有 UNO 要报）的时长；不传用 UNO_WINDOW_TIMEOUT_MS */
  unoWindowTimeoutMs?: number;
  /** 跳牌窗口（没有 UNO 要报）的时长；不传用 JUMP_IN_WINDOW_TIMEOUT_MS */
  jumpInWindowTimeoutMs?: number;
  /**
   * 自动行动（AI 座位、托管断线真人）的策略动作被规则引擎拒绝时的回调；
   * 策略只从合法动作里挑，这不应该发生，默认什么都不做，测试注入它来断言。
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
  const turnTimeoutMs = options.turnTimeoutMs ?? TURN_TIMEOUT_MS;
  const unoWindowTimeoutMs =
    options.unoWindowTimeoutMs ?? UNO_WINDOW_TIMEOUT_MS;
  const jumpInWindowTimeoutMs =
    options.jumpInWindowTimeoutMs ?? JUMP_IN_WINDOW_TIMEOUT_MS;
  const onAutoActionRejected = options.onAutoActionRejected ?? (() => {});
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
    const snapshot: RoomSnapshot = {
      roomCode: room.code,
      state: room.state,
      hostPlayerId: room.hostPlayerId,
      seats: room.members.map((member): RoomSeat => ({
        playerId: member.playerId,
        nickname: member.nickname,
        isAi: member.isAi,
        connected: member.isAi || member.session !== undefined,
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
  function broadcastSnapshot(room: Room): void {
    for (const member of room.members) {
      const message: RoomSnapshotMessage = {
        type: "room_snapshot",
        room: buildSnapshot(room, member),
        // 每条快照都带服务器时间，客户端据此校准时钟
        serverTime: clock.now(),
        // 本回合的截止时间；不计时（大厅、单人加 AI、轮到 AI 或断线真人、
        // 期限已用于超时代作）时是 null
        turnDeadline:
          room.turnDeadline !== undefined && !room.turnDeadline.actedOnTimeout
            ? room.turnDeadline.at
            : null,
      };
      // 对局事件随快照下发：发给本人后清掉他的积压队列
      if (room.match !== undefined && member.pendingEvents.length > 0) {
        message.events = member.pendingEvents;
        member.pendingEvents = [];
      }
      member.session?.send(message);
    }
  }

  /** 这次对局状态变化产生的事件，记到每位成员的名下，等下次广播随快照带走 */
  function appendEvents(room: Room, events: MatchEvent[]): void {
    if (events.length === 0) {
      return;
    }
    for (const member of room.members) {
      member.pendingEvents.push(...events);
    }
  }

  /** 连接与房间的反查：一条连接同一时间至多在一个房间里 */
  const sessionRooms = new Map<Session, Room>();

  /** 解绑只在「这条连接当前绑定的就是本房间」时做，绝不解掉别的房间的绑定 */
  function unbind(room: Room, session: Session): void {
    if (sessionRooms.get(session) === room) {
      sessionRooms.delete(session);
    }
  }

  function deleteRoom(room: Room): void {
    room.cancelIdleTimer();
    room.cancelAutoActionTimer();
    room.cancelTurnDeadlineTimer();
    room.cancelWindowTimer();
    rooms.delete(room.code);
    for (const member of room.members) {
      if (member.session !== undefined) {
        unbind(room, member.session);
      }
    }
  }

  /** 空闲过期：向仍在房间里的每位真人提示并删除房间（绑定随之解除） */
  function expireRoom(room: Room): void {
    for (const member of room.members) {
      member.session?.send({
        type: "error",
        code: ERROR_CODES.ROOM_EXPIRED,
        message: ROOM_EXPIRED_TEXT,
      });
    }
    deleteRoom(room);
  }

  /** 每次状态变化（有人加入、离开、被移出，以及将来的改房规等）都重排空闲定时器 */
  function touchRoom(room: Room): void {
    room.cancelIdleTimer();
    room.cancelIdleTimer = clock.setTimeout(
      () => expireRoom(room),
      ROOM_IDLE_EXPIRE_MS,
    );
  }

  /**
   * 把一位成员移出房间：座位释放，其余真人收到新快照；
   * 房主离开时房主立即转给加入最早的真人（不转回）；没有真人时删除房间。
   * 移出者与房间的绑定在这里解除，之后其连接可以建房或再加入。
   */
  function removeMember(room: Room, member: RoomMember): void {
    const index = room.members.indexOf(member);
    if (index === -1) {
      return;
    }
    const wasHost = room.hostPlayerId === member.playerId;
    room.members.splice(index, 1);
    if (member.session !== undefined) {
      unbind(room, member.session);
    }
    // 成员变动会改变座位的在线状态：作废旧的自动行动、回合期限与响应窗口定时器
    room.cancelAutoActionTimer();
    room.cancelTurnDeadlineTimer();
    room.cancelWindowTimer();
    room.turnDeadline = undefined;
    if (!room.members.some((current) => !current.isAi)) {
      // 房间里没有真人了：房间删除，无人需要通知
      deleteRoom(room);
      return;
    }
    if (wasHost) {
      const earliestHuman = room.members.find((current) => !current.isAi);
      if (earliestHuman !== undefined) {
        room.hostPlayerId = earliestHuman.playerId;
      }
    }
    touchRoom(room);
    broadcastSnapshot(room);
  }

  function handleLeaveRoom(session: Session): void {
    const room = sessionRooms.get(session);
    if (room === undefined) {
      // 不在任何房间里：忽略
      return;
    }
    const member = room.members.find((current) => current.session === session);
    if (member === undefined) {
      return;
    }
    if (room.state === "match") {
      // 对局中离开等同断线：座位保留到对局结束，托管由自动行动接管
      handleDisconnectDuringMatch(session, room);
      return;
    }
    removeMember(room, member);
  }

  /** 对局中断线：座位保留、解除绑定，其余真人收到新快照；房间不因此删除 */
  function handleDisconnectDuringMatch(session: Session, room: Room): void {
    const member = room.members.find((current) => current.session === session);
    if (member === undefined) {
      return;
    }
    member.session = undefined;
    unbind(room, session);
    touchRoom(room);
    // 先重排定时器再广播：快照要带座位在线状态变化之后的回合截止时间
    scheduleAutoActionIfNeeded(room);
    scheduleTurnDeadlineIfNeeded(room);
    broadcastSnapshot(room);
  }

  function handleRemoveSeat(
    message: RemoveSeatMessage,
    session: Session,
  ): void {
    const room = sessionRooms.get(session);
    if (room === undefined) {
      // 不在房间里就不是房主
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    const host = room.members.find(
      (current) => current.playerId === room.hostPlayerId,
    );
    if (host === undefined || host.session !== session) {
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    if (room.state !== "lobby") {
      // 只有大厅里可以调整座位
      sendError(session, ERROR_CODES.NOT_IN_LOBBY, NOT_IN_LOBBY_TEXT);
      return;
    }
    const target = room.members.find(
      (current) => current.playerId === message.playerId,
    );
    if (target === undefined) {
      // 目标座位不存在：忽略
      return;
    }
    if (target.session === session) {
      // 房主对自己调用等同主动离开：不发 kicked
      removeMember(room, target);
      return;
    }
    if (target.isAi) {
      // AI 座位直接移除，没有人需要收 kicked
      removeMember(room, target);
      return;
    }
    target.session?.send({ type: "kicked" });
    removeMember(room, target);
  }

  /** AI 昵称：AI 加房间级递增序号，同一房间里不重名 */
  function nextAiNickname(room: Room): string {
    room.nextAiNumber += 1;
    return `AI${room.nextAiNumber}`;
  }

  /** 添加 AI：仅房主、仅大厅、座位未满；AI 没有连接和凭据 */
  function handleAddAi(session: Session): void {
    const room = sessionRooms.get(session);
    if (room === undefined) {
      // 不在房间里就不是房主
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    const host = room.members.find(
      (current) => current.playerId === room.hostPlayerId,
    );
    if (host === undefined || host.session !== session) {
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    if (room.state !== "lobby") {
      sendError(session, ERROR_CODES.NOT_IN_LOBBY, NOT_IN_LOBBY_TEXT);
      return;
    }
    if (room.members.length >= MAX_SEATS) {
      sendError(session, ERROR_CODES.ROOM_FULL, ROOM_FULL_TEXT);
      return;
    }
    const member: RoomMember = {
      playerId: newPlayerId(),
      nickname: nextAiNickname(room),
      isAi: true,
      credential: "",
      pendingEvents: [],
    };
    room.members.push(member);
    touchRoom(room);
    broadcastSnapshot(room);
  }

  /** 设置房规：仅房主、仅大厅；成功后更新房规并广播快照 */
  function handleSetHouseRules(
    message: SetHouseRulesMessage,
    session: Session,
  ): void {
    const room = sessionRooms.get(session);
    if (room === undefined) {
      // 不在房间里就不是房主
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    const host = room.members.find(
      (current) => current.playerId === room.hostPlayerId,
    );
    if (host === undefined || host.session !== session) {
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    if (room.state !== "lobby") {
      // 只有大厅里可以调整房规
      sendError(session, ERROR_CODES.NOT_IN_LOBBY, NOT_IN_LOBBY_TEXT);
      return;
    }
    room.houseRules = {
      stacking: message.houseRules.stacking,
      sevenZero: message.houseRules.sevenZero,
      jumpIn: message.houseRules.jumpIn,
    };
    touchRoom(room);
    broadcastSnapshot(room);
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
    // 一条连接同一时间至多在一个房间：已绑定就拒绝，绝不覆盖旧绑定
    if (sessionRooms.get(session) !== undefined) {
      sendError(session, ERROR_CODES.ALREADY_IN_ROOM, ALREADY_IN_ROOM_TEXT);
      return;
    }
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
      pendingEvents: [],
    };
    const room: Room = {
      code: newRoomCode(),
      state: "lobby",
      hostPlayerId: member.playerId,
      members: [member],
      houseRules: { stacking: false, sevenZero: false, jumpIn: false },
      nextAiNumber: 0,
      cancelIdleTimer: () => {},
      cancelAutoActionTimer: () => {},
      cancelTurnDeadlineTimer: () => {},
      cancelWindowTimer: () => {},
    };
    rooms.set(room.code, room);
    sessionRooms.set(session, room);
    touchRoom(room);
    session.send({ type: "room_joined", credential: member.credential });
    broadcastSnapshot(room);
  }

  function handleJoinRoom(message: JoinRoomMessage, session: Session): void {
    // 一条连接同一时间至多在一个房间：已绑定就拒绝，绝不覆盖旧绑定
    if (sessionRooms.get(session) !== undefined) {
      sendError(session, ERROR_CODES.ALREADY_IN_ROOM, ALREADY_IN_ROOM_TEXT);
      return;
    }
    const resolved = resolveNickname(message.nickname);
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
    if (room.members.length >= MAX_SEATS) {
      sendError(session, ERROR_CODES.ROOM_FULL, ROOM_FULL_TEXT);
      return;
    }
    const member: RoomMember = {
      playerId: newPlayerId(),
      nickname: resolved.nickname,
      isAi: false,
      credential: newCredential(),
      session,
      pendingEvents: [],
    };
    room.members.push(member);
    sessionRooms.set(session, room);
    touchRoom(room);
    session.send({ type: "room_joined", credential: member.credential });
    broadcastSnapshot(room);
  }

  /**
   * 把一个对局动作提交给规则引擎并把成功的结果落进房间：
   * 更新对局、事件记到成员名下、重排空闲定时器、广播带事件的快照。
   * 失败返回原因且状态不变；房间不在对局中一律按 wrong_phase 拒绝。
   */
  function commitAction(
    room: Room,
    playerId: string,
    action: MatchAction,
  ): { ok: false; reason: IllegalActionReason } | { ok: true } {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return { ok: false, reason: "wrong_phase" };
    }
    const result = submitAction(match, playerId, action);
    if (!result.ok) {
      return result;
    }
    applyMatchResult(room, result);
    return { ok: true };
  }

  /**
   * 把规则引擎的成功结果落进房间（commitAction 和响应窗口到期共用）：
   * 更新对局、事件记到成员名下、重排空闲定时器、广播带事件的快照。
   * 规则引擎进入已结束时房间切到结算，对局对象保留，快照继续带各人的结算视图。
   */
  function applyMatchResult(
    room: Room,
    result: Extract<MatchResult, { ok: true }>,
  ): void {
    room.match = result.match;
    const viewer = room.members[0];
    if (
      viewer !== undefined &&
      getView(result.match, viewer.playerId).phase === "finished"
    ) {
      room.state = "result";
    }
    appendEvents(room, result.events);
    touchRoom(room);
    // 先重排定时器再广播：快照要带本次状态变化之后的回合截止时间
    scheduleWindowTimerIfNeeded(room);
    scheduleAutoActionIfNeeded(room);
    scheduleTurnDeadlineIfNeeded(room);
    broadcastSnapshot(room);
  }

  /**
   * 响应窗口计时：窗口打开时排一个定时器，到点调规则引擎的
   * expireResponseWindow 并走 commitAction 的同一路径广播。
   * 时长按窗口是否是 UNO 窗口（responseWindow.unoPending，有 UNO 要报）取
   * 3 秒或 2 秒；窗口因报 UNO（跳牌房规关闭时）或抓 UNO 成功提前关闭后，
   * 下一次状态变化会在这里取消已无窗口的定时器。同一房间至多一个窗口定时器。
   */
  function scheduleWindowTimerIfNeeded(room: Room): void {
    room.cancelWindowTimer();
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    const view = firstMemberView(room);
    const window = view?.responseWindow;
    if (
      view === undefined ||
      view.phase !== "response_window" ||
      window === undefined
    ) {
      return;
    }
    const timeoutMs = window.unoPending
      ? unoWindowTimeoutMs
      : jumpInWindowTimeoutMs;
    room.cancelWindowTimer = clock.setTimeout(() => {
      expireResponseWindowAndBroadcast(room);
    }, timeoutMs);
  }

  /** 响应窗口到点：调规则引擎的到期结算并走 commitAction 的同一路径广播 */
  function expireResponseWindowAndBroadcast(room: Room): void {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    const view = firstMemberView(room);
    if (view === undefined || view.phase !== "response_window") {
      // 窗口已被报 UNO 或抓 UNO 关闭：什么都不做
      return;
    }
    const result = expireResponseWindow(match);
    if (result.ok) {
      applyMatchResult(room, result);
    }
  }

  /** 用第一位成员的视角取当前对局视图（阶段与公共字段对所有成员一致） */
  function firstMemberView(room: Room): MatchView | undefined {
    const match = room.match;
    const viewer = room.members[0];
    if (match === undefined || viewer === undefined) {
      return undefined;
    }
    return getView(match, viewer.playerId);
  }

  /**
   * 每次对局状态变化（或成员在线状态变化）后看轮到谁：轮到 AI 或已断线的真人时，
   * 先取消旧的定时器再排一个新的，到点走和真人完全相同的提交路径。
   * 轮到在线真人、对局已结束或房间不在对局中时不排。
   */
  function scheduleAutoActionIfNeeded(room: Room): void {
    room.cancelAutoActionTimer();
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    const viewer = room.members[0];
    if (viewer === undefined) {
      return;
    }
    const view = getView(match, viewer.playerId);
    if (view.phase === "finished") {
      return;
    }
    const current = room.members.find(
      (member) => member.playerId === view.currentPlayerId,
    );
    if (current === undefined) {
      return;
    }
    if (!current.isAi && current.session !== undefined) {
      return;
    }
    room.cancelAutoActionTimer = clock.setTimeout(() => {
      // 自动行动的任何异常都不允许冒出定时器：吞掉，对局留在当前状态，
      // 等回合超时等其它兜底路径处理
      try {
        runAutoAction(room, current);
      } catch {
        // 异常已被拦截；这里没有日志设施，不额外处理
      }
    }, autoActionDelayMs);
  }

  /**
   * 自动行动到点：按 AI 贪心策略（AI 座位和托管的断线真人同一套）决定动作
   * 并提交，commitAction 里接着重排下一位。策略返回 null 表示没有需要做的事
   * （例如响应窗口里不能跳也不能抓），什么都不做；策略给出的动作万一被
   * 规则引擎拒绝（不应该发生），回退到视图里的第一个合法动作，保证对局不卡死。
   */
  function runAutoAction(room: Room, member: RoomMember): void {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    const view = getView(match, member.playerId);
    const chosen = chooseAiAction(view, random);
    if (chosen === null) {
      return;
    }
    const result = commitAction(room, member.playerId, chosen);
    if (!result.ok) {
      onAutoActionRejected(member.playerId, chosen, result.reason);
      const fallback = view.legalActions[0];
      if (fallback !== undefined) {
        commitAction(room, member.playerId, fallback);
      }
    }
  }

  /**
   * 回合计时：一个回合一个期限。轮到在线真人、且房间里的真人（含断线但
   * 座位保留的）达到 2 名时，给他这个回合排一个期限，覆盖等待出牌、等待出
   * 摸到的牌、等待选择、等待摸牌回应所有阶段——阶段切换不重新计时，
   * 轮到的玩家变了才开始新的期限；到点已代为行动过的回合不再重新计时。
   * 单人加 AI 不计时；AI 和断线真人由自动行动接管，不排期限。
   * 每次先取消旧的定时器再判断，同一房间同一时间至多一个期限定时器。
   */
  function scheduleTurnDeadlineIfNeeded(room: Room): void {
    room.cancelTurnDeadlineTimer();
    const current = currentTurnMember(room);
    if (
      current === undefined ||
      current.isAi ||
      current.session === undefined ||
      room.members.filter((member) => !member.isAi).length < 2
    ) {
      // 不计时：清掉上一回合可能残留的期限记录
      room.turnDeadline = undefined;
      return;
    }
    if (
      room.turnDeadline === undefined ||
      room.turnDeadline.playerId !== current.playerId
    ) {
      // 轮到的玩家变了（或本回合还没有期限）：开始一个新的期限
      room.turnDeadline = {
        playerId: current.playerId,
        at: clock.now() + turnTimeoutMs,
        actedOnTimeout: false,
      };
    }
    if (room.turnDeadline.actedOnTimeout) {
      // 到点已代为行动、回合还没交出去（例如选完颜色仍轮到他）：不再计时
      return;
    }
    const deadlineAt = room.turnDeadline.at;
    room.cancelTurnDeadlineTimer = clock.setTimeout(() => {
      runTurnDeadline(room, current, deadlineAt);
    }, deadlineAt - clock.now());
  }

  /** 轮到谁：对局不在进行中、已结束或座位不存在时是 undefined */
  function currentTurnMember(room: Room): RoomMember | undefined {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return undefined;
    }
    const viewer = room.members[0];
    if (viewer === undefined) {
      return undefined;
    }
    const view = getView(match, viewer.playerId);
    // 响应窗口不计时：期限在窗口结束、下一位玩家可以行动之后才开始
    if (view.phase === "finished" || view.phase === "response_window") {
      return undefined;
    }
    return room.members.find(
      (member) => member.playerId === view.currentPlayerId,
    );
  }

  /** 回合期限到点：按当前阶段代为提交，走和真人完全相同的提交路径 */
  function runTurnDeadline(
    room: Room,
    member: RoomMember,
    deadlineAt: number,
  ): void {
    const match = room.match;
    if (
      room.state !== "match" ||
      match === undefined ||
      room.turnDeadline?.at !== deadlineAt
    ) {
      // 对局已结束或期限已被别的状态变化取代：什么都不做
      return;
    }
    // 这个回合的期限已经用掉：即使代作后仍轮到他，也不再重新计时
    room.turnDeadline.actedOnTimeout = true;
    const view = getView(match, member.playerId);
    if (view.phase === "awaiting_play") {
      // 等待出牌超时：代为摸一张；摸到能出的牌也不出，紧接着放弃出牌
      const result = commitAction(room, member.playerId, { type: "draw" });
      const after =
        result.ok && room.match !== undefined
          ? getView(room.match, member.playerId)
          : undefined;
      if (after?.phase === "awaiting_play_drawn") {
        commitAction(room, member.playerId, { type: "keep_drawn" });
      }
      return;
    }
    if (view.phase === "awaiting_play_drawn") {
      commitAction(room, member.playerId, { type: "keep_drawn" });
      return;
    }
    if (view.phase === "awaiting_choice") {
      // 按等待的东西分流：选颜色按 AI 的规则（手里最多的颜色，平局按固定
      // 顺序）；7/0 换牌选对象选手牌最少的其他玩家
      if (view.pendingChoice?.kind === "swap_target") {
        commitAction(room, member.playerId, {
          type: "choose_swap_target",
          targetPlayerId: pickAutoSwapTarget(match, member.playerId),
        });
        return;
      }
      commitAction(room, member.playerId, {
        type: "choose_color",
        color: pickAutoColor(match, member.playerId),
      });
      return;
    }
    if (view.phase === "awaiting_draw_response") {
      commitAction(room, member.playerId, { type: "accept_draw" });
      return;
    }
    // 其余阶段（响应窗口等）还没有接入：什么都不做，期限视为已耗尽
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
    const member = room.members.find((current) => current.session === session);
    if (member === undefined) {
      sendError(
        session,
        ERROR_CODES.ILLEGAL_ACTION,
        ILLEGAL_ACTION_TEXTS.wrong_phase,
      );
      return;
    }
    const result = commitAction(room, member.playerId, action);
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
    const room = sessionRooms.get(session);
    if (room === undefined) {
      // 不在房间里就不是房主
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    const host = room.members.find(
      (current) => current.playerId === room.hostPlayerId,
    );
    if (host === undefined || host.session !== session) {
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    if (room.state !== "result") {
      // 只有对局结束后才能再来一局
      sendError(session, ERROR_CODES.NOT_IN_RESULT, NOT_IN_RESULT_TEXT);
      return;
    }
    room.state = "lobby";
    room.match = undefined;
    // 对局清掉，回合期限与响应窗口的定时器随之作废
    room.cancelTurnDeadlineTimer();
    room.cancelWindowTimer();
    room.turnDeadline = undefined;
    // 对局的事件队列随对局一起清掉，下一局从开局事件重新开始
    for (const member of room.members) {
      member.pendingEvents = [];
    }
    touchRoom(room);
    broadcastSnapshot(room);
  }

  /** 开始对局：仅房主、仅大厅、至少 2 名玩家；对局对象存在房间上 */
  function handleStartMatch(session: Session): void {
    const room = sessionRooms.get(session);
    if (room === undefined) {
      // 不在房间里就不是房主
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    const host = room.members.find(
      (current) => current.playerId === room.hostPlayerId,
    );
    if (host === undefined || host.session !== session) {
      sendError(session, ERROR_CODES.NOT_HOST, NOT_HOST_TEXT);
      return;
    }
    if (room.state !== "lobby") {
      sendError(session, ERROR_CODES.NOT_IN_LOBBY, NOT_IN_LOBBY_TEXT);
      return;
    }
    if (room.members.length < 2) {
      sendError(
        session,
        ERROR_CODES.NOT_ENOUGH_PLAYERS,
        NOT_ENOUGH_PLAYERS_TEXT,
      );
      return;
    }
    const match = createMatch({
      seed: random.nextInt(MATCH_SEAT_SEED_EXCLUSIVE),
      houseRules: room.houseRules,
      players: room.members.map((member) => ({
        playerId: member.playerId,
        isAi: member.isAi,
      })),
    });
    room.state = "match";
    room.match = match;
    // 开局事件（match_started 加首张效果）随开局那次广播下发
    appendEvents(room, getOpeningEvents(match));
    touchRoom(room);
    // 先重排定时器再广播：开局快照就要带起始玩家的回合截止时间
    scheduleAutoActionIfNeeded(room);
    scheduleTurnDeadlineIfNeeded(room);
    broadcastSnapshot(room);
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
      if (room !== undefined && room.state === "match") {
        // 对局中断线：座位保留到对局结束，重连挤位由后续任务接手
        handleDisconnectDuringMatch(session, room);
        return;
      }
      handleLeaveRoom(session);
    },
  };
}
