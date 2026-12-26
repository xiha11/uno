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
  type ReconnectMessage,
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

export const MAX_SEATS = 8;
export const NICKNAME_MAX_LENGTH = 16;
/**
 * 昵称加固（规格没有要求）要剔除的码点区间：C0/C1 控制字符、双向文本控制
 * 与隔离符、零宽字符（含 U+FEFF）。这些字符会原样下发给房间里的所有人，
 * 可以用来搅乱座位名或做视觉欺骗；孤立代理项单独判断（见
 * isStrippedNicknameCodePoint），合法的代理对不受影响。
 */
const NICKNAME_STRIP_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f], // C0 控制字符（含换行、制表符）
  [0x007f, 0x009f], // C1 控制字符（含 DEL）
  [0x202a, 0x202e], // 双向文本控制字符
  [0x2066, 0x2069], // 双向文本隔离符
  [0x200b, 0x200f], // 零宽字符与书写方向标记
  [0xfeff, 0xfeff], // 零宽不换行空格（BOM）
];

function isStrippedNicknameCodePoint(codePoint: number): boolean {
  // for…of 按码点迭代字符串：码点还落在代理对区间，说明这是孤立代理项
  //（合法的代理对会迭代成一个辅助平面码点），整段剔除
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
    return true;
  }
  return NICKNAME_STRIP_RANGES.some(
    ([lo, hi]) => codePoint >= lo && codePoint <= hi,
  );
}

/** 剔除昵称里的控制字符、双向文本控制、零宽字符和孤立代理项 */
function stripNicknameCharacters(nickname: string): string {
  let stripped = "";
  for (const char of nickname) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (!isStrippedNicknameCodePoint(codePoint)) {
      stripped += char;
    }
  }
  return stripped;
}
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
const MATCH_SEED_EXCLUSIVE = 2 ** 32;

interface RoomPlayer {
  playerId: string;
  nickname: string;
  isAi: boolean;
  /** 匿名重连凭据；只发给本人，绝不出现在其他真人的消息里；AI 没有凭据 */
  credential: string;
  /**
   * 真人当前绑定的连接；AI 没有连接。对局中断线时置回 undefined（座位
   * 保留、立即托管）；大厅和结算里断线座位保留 60 秒，到期才移出。
   */
  session?: Session;
  /**
   * 自上次随快照下发给这位成员以来积攒的对局事件；每次广播随各自的快照带走
   * 并清空。重连的第一份快照不带旧事件（断线期间的积攒随重连清掉，界面以
   * 完整快照为准），其余真人在下次广播里拿到各自的积压。
   */
  pendingEvents: MatchEvent[];
}

/** 断线相关定时器的用途：大厅/结算的座位保留，对局中断线房主的转移 */
type DisconnectTimerKind = "lobby_grace" | "host_transfer";

interface Room {
  code: string;
  state: RoomState;
  hostPlayerId: string;
  /** 座位按加入顺序排列 */
  players: RoomPlayer[];
  houseRules: HouseRules;
  /** AI 昵称序号：房间级计数器，只增不减，保证同一房间里 AI 不重名 */
  nextAiNumber: number;
  /** 进行中的对局；房间状态是 "match" 或 "result" 时存在，成员与开局时的座位一一对应 */
  match?: Match;
  /** 空闲过期定时器的取消函数；每次状态变化重排 */
  cancelIdleTimer: () => void;
  /**
   * 自动行动定时器的登记列表；同一时间可以有多个（响应窗口里每个
   * 需要自动行动的座位至多一个），每次状态变化先全部取消再重排。
   * 登记连同座位的归属：重连收回控制权时按座位单独取消。
   * isRetry 标记失败后的那次重试：重试仍失败不再重排，直接走阶段回退。
   */
  autoActionTimers: Array<{
    player: RoomPlayer;
    cancel: () => void;
    isRetry?: boolean;
  }>;
  /**
   * 断线相关定时器的登记列表，记录所属座位和用途：
   * lobby_grace＝大厅/结算断线座位的保留定时器（到期等同主动离开）；
   * host_transfer＝对局中断线房主的转移定时器（到期把房主转给加入最早的
   * 真人座位）。同一座位同一种用途至多一个；重连、移出、开局、删房时取消。
   */
  disconnectTimers: Array<{
    player: RoomPlayer;
    kind: DisconnectTimerKind;
    cancel: () => void;
  }>;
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
  /**
   * 当前响应窗口的记录：出牌者、开窗那一刻的时刻和时长。窗口时长固定
   * （规格：有 UNO 要报 3 秒，否则跳牌窗口 2 秒），窗口里发生报 UNO、
   * 抓错、断线等状态变化只重排定时器、不重开窗口；只有窗口新开（出牌者
   * 变了，或从没有窗口进入窗口）时才重建记录，窗口关闭时清掉。
   * AI 抓 UNO 的「窗口第 2 秒」和跳牌延迟都以 at 起算。
   */
  responseWindow?: {
    playerId: string;
    at: number;
    timeoutMs: number;
  };
}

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

  /**
   * 先剔除危险字符，再去掉首尾空白；剔除后为空用随机昵称；长度按剔除后的
   * UTF-16 单元数算，超过 16 个字符视为结构不合法
   */
  function resolveNickname(
    nickname: string | undefined,
  ): { ok: true; nickname: string } | { ok: false } {
    const trimmed = stripNicknameCharacters(nickname ?? "").trim();
    if (trimmed.length > NICKNAME_MAX_LENGTH) {
      return { ok: false };
    }
    if (trimmed.length === 0) {
      return { ok: true, nickname: newRandomNickname() };
    }
    return { ok: true, nickname: trimmed };
  }

  function buildSnapshot(room: Room, viewer: RoomPlayer): RoomSnapshot {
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
          room.state === "match" &&
          !player.isAi &&
          player.session === undefined,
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
    for (const player of room.players) {
      const message: RoomSnapshotMessage = {
        type: "room_snapshot",
        room: buildSnapshot(room, player),
        // 每条快照都带服务器时间，客户端据此校准时钟
        serverTime: clock.now(),
        // 本回合的截止时间；不计时（大厅、单人加 AI、轮到 AI 或断线真人、
        // 期限已用于超时代作）时是 null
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

  /** 这次对局状态变化产生的事件，记到每位成员的名下，等下次广播随快照带走 */
  function appendEvents(room: Room, events: MatchEvent[]): void {
    if (events.length === 0) {
      return;
    }
    for (const player of room.players) {
      player.pendingEvents.push(...events);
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

  /** 取消这个房间里所有自动行动定时器（重排前、房间删除、成员变动时调用） */
  function cancelAutoActionTimers(room: Room): void {
    for (const timer of room.autoActionTimers) {
      timer.cancel();
    }
    room.autoActionTimers = [];
  }

  /**
   * 取消一个座位名下的自动行动定时器（重连收回控制权时调用）：
   * 座位回到真人自己手里后，不再替他自动行动；其他座位的定时器保留。
   */
  function cancelAutoActionTimersForSeat(room: Room, player: RoomPlayer): void {
    const remaining: Array<{ player: RoomPlayer; cancel: () => void }> = [];
    for (const timer of room.autoActionTimers) {
      if (timer.player === player) {
        timer.cancel();
      } else {
        remaining.push(timer);
      }
    }
    room.autoActionTimers = remaining;
  }

  /** 取消这个房间里所有断线相关定时器（开局重排、房间删除时调用） */
  function cancelDisconnectTimers(room: Room): void {
    for (const timer of room.disconnectTimers) {
      timer.cancel();
    }
    room.disconnectTimers = [];
  }

  /**
   * 取消一个座位名下的断线定时器；kind 省略时取消全部用途。
   * 重连收回控制权、座位被移出时调用；其他座位的定时器保留。
   */
  function cancelDisconnectTimersForSeat(
    room: Room,
    player: RoomPlayer,
    kind?: DisconnectTimerKind,
  ): void {
    const remaining: Array<{
      player: RoomPlayer;
      kind: DisconnectTimerKind;
      cancel: () => void;
    }> = [];
    for (const timer of room.disconnectTimers) {
      if (
        timer.player === player &&
        (kind === undefined || timer.kind === kind)
      ) {
        timer.cancel();
      } else {
        remaining.push(timer);
      }
    }
    room.disconnectTimers = remaining;
  }

  /**
   * 大厅/结算断线：给座位排保留定时器，到期等同主动离开（移出座位，
   * 他是房主则按现有的离开规则转移房主）。重复排时先取消旧的，
   * 保留期从最后一次断线重新起算。
   */
  function scheduleLobbyGraceTimer(room: Room, player: RoomPlayer): void {
    cancelDisconnectTimersForSeat(room, player, "lobby_grace");
    const cancel = clock.setTimeout(() => {
      try {
        // 会话还在说明定时器本应已被取消（重连/移出路径）：兜底不再移出
        if (player.session !== undefined) {
          return;
        }
        removePlayer(room, player);
      } catch (error) {
        console.error(
          `[uno-server] 房间 ${room.code} 的大厅保留定时器回调抛出异常`,
          error,
        );
      }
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
      try {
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
        touchRoom(room);
        broadcastSnapshot(room);
      } catch (error) {
        console.error(
          `[uno-server] 房间 ${room.code} 的房主转移定时器回调抛出异常`,
          error,
        );
      }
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

  /** 每次状态变化（有人加入、离开、被移出，以及将来的改房规等）都重排空闲定时器 */
  function touchRoom(room: Room): void {
    room.cancelIdleTimer();
    room.cancelIdleTimer = clock.setTimeout(() => {
      // 定时器回调的异常防护：空闲过期失败不允许带崩整个服务器进程
      try {
        expireRoom(room);
      } catch (error) {
        console.error(
          `[uno-server] 房间 ${room.code} 的空闲过期定时器回调抛出异常`,
          error,
        );
      }
    }, ROOM_IDLE_EXPIRE_MS);
  }

  /**
   * 把一位成员移出房间：座位释放，其余真人收到新快照；
   * 房主离开时房主立即转给加入最早的真人（不转回）；没有真人时删除房间。
   * 移出者与房间的绑定在这里解除，之后其连接可以建房或再加入。
   */
  function removePlayer(room: Room, player: RoomPlayer): void {
    const index = room.players.indexOf(player);
    if (index === -1) {
      return;
    }
    const wasHost = room.hostPlayerId === player.playerId;
    room.players.splice(index, 1);
    if (player.session !== undefined) {
      unbind(room, player.session);
    }
    // 成员变动会改变座位的在线状态：作废旧的和被移出者名下的全部定时器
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
    touchRoom(room);
    broadcastSnapshot(room);
  }

  function handleLeaveRoom(session: Session): void {
    const room = sessionRooms.get(session);
    if (room === undefined) {
      // 不在任何房间里：忽略
      return;
    }
    const player = room.players.find((current) => current.session === session);
    if (player === undefined) {
      return;
    }
    if (room.state === "match") {
      // 对局中离开等同断线：座位保留到对局结束，托管由自动行动接管
      handleDisconnectDuringMatch(session, room);
      return;
    }
    removePlayer(room, player);
  }

  /**
   * 对局中断线：座位保留到对局结束、立即托管（快照 takeover 为 true，轮到
   * 他时由自动行动代打）；断线的是房主时另排转移定时器，60 秒后房主转给
   * 加入最早的真人，座位和对局都不受影响。解除绑定，其余真人收到新快照。
   */
  function handleDisconnectDuringMatch(session: Session, room: Room): void {
    const player = room.players.find((current) => current.session === session);
    if (player === undefined) {
      return;
    }
    player.session = undefined;
    unbind(room, session);
    if (room.hostPlayerId === player.playerId) {
      scheduleHostTransferTimer(room, player);
    }
    touchRoom(room);
    // 先重排定时器再广播：快照要带座位在线状态变化之后的回合截止时间
    scheduleAutoActionIfNeeded(room);
    reevaluateTurnDeadlineOnDisconnect(room);
    broadcastSnapshot(room);
  }

  /**
   * 大厅或结算里断线：座位保留 lobbyDisconnectGraceMs，到期等同主动离开
   * （移出座位，他是房主则按现有的离开规则转移房主）；其余真人收到座位
   * 断线的新快照。绑定解除。
   */
  function handleDisconnectOutsideMatch(session: Session, room: Room): void {
    const player = room.players.find((current) => current.session === session);
    if (player === undefined) {
      return;
    }
    player.session = undefined;
    unbind(room, session);
    touchRoom(room);
    scheduleLobbyGraceTimer(room, player);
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
    const host = room.players.find(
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
    const target = room.players.find(
      (current) => current.playerId === message.playerId,
    );
    if (target === undefined) {
      // 目标座位不存在：忽略
      return;
    }
    if (target.session === session) {
      // 房主对自己调用等同主动离开：不发 kicked
      removePlayer(room, target);
      return;
    }
    if (target.isAi) {
      // AI 座位直接移除，没有人需要收 kicked
      removePlayer(room, target);
      return;
    }
    target.session?.send({ type: "kicked", reason: "removed" });
    removePlayer(room, target);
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
    const host = room.players.find(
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
    if (room.players.length >= MAX_SEATS) {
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
    const host = room.players.find(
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
    if (room.players.length >= MAX_SEATS) {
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
    broadcastSnapshot(room);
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
    // 一条连接同一时间至多在一个房间：已绑定就拒绝，绝不覆盖旧绑定
    if (sessionRooms.get(session) !== undefined) {
      sendError(session, ERROR_CODES.ALREADY_IN_ROOM, ALREADY_IN_ROOM_TEXT);
      return;
    }
    let foundRoom: Room | undefined;
    let foundMember: RoomPlayer | undefined;
    for (const room of rooms.values()) {
      const player = room.players.find(
        (current) => current.credential === message.credential,
      );
      if (player !== undefined) {
        foundRoom = room;
        foundMember = player;
        break;
      }
    }
    if (foundRoom === undefined || foundMember === undefined) {
      sendError(session, ERROR_CODES.ROOM_NOT_FOUND, ROOM_NOT_FOUND_TEXT);
      return;
    }
    const room = foundRoom;
    const player = foundMember;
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
    resumeTurnDeadlineOnReconnect(room, player);
    session.send({ type: "room_joined", credential: player.credential });
    // 重连的第一份快照不带事件：断线期间积攒的旧事件随重连清掉，界面以
    // 快照为准（其他人照常在这次广播里拿到各自的积压事件）
    player.pendingEvents = [];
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
    const viewer = room.players[0];
    if (
      viewer !== undefined &&
      getView(result.match, viewer.playerId).phase === "finished"
    ) {
      room.state = "result";
      // 对局结束时仍断线的真人按大厅处理：排保留定时器，到期移出
      for (const player of room.players) {
        if (!player.isAi && player.session === undefined) {
          scheduleLobbyGraceTimer(room, player);
        }
      }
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
   * 时长在开窗那一刻按窗口是否为有 UNO 要报的响应窗口（responseWindow
   * .unoPending）定死，记进 room.responseWindow.timeoutMs；窗口因报 UNO
   * （跳牌房规关闭时）或抓 UNO 成功提前关闭后，下一次状态变化会在这里
   * 取消已无窗口的定时器。同一房间至多一个窗口定时器。
   * 这里同时维护窗口记录（room.responseWindow）：只有窗口新开（出牌者变了，
   * 或从没有窗口进入窗口）才重建记录；窗口里发生报 UNO、抓错、断线等
   * 状态变化时只按「开窗时刻 + 当时定下的时长」重排定时器——窗口时长
   * 固定，不会因为窗口内的动作续期（规格：只有跳牌才为新打出的牌重新开窗）。
   */
  function scheduleWindowTimerIfNeeded(room: Room): void {
    room.cancelWindowTimer();
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      room.responseWindow = undefined;
      return;
    }
    const view = firstPlayerView(room);
    const window = view?.responseWindow;
    if (
      view === undefined ||
      view.phase !== "response_window" ||
      window === undefined
    ) {
      room.responseWindow = undefined;
      return;
    }
    if (
      room.responseWindow === undefined ||
      room.responseWindow.playerId !== window.playerId
    ) {
      // 窗口新开：时长在开窗那一刻定死，之后窗口内的动作不改变它
      room.responseWindow = {
        playerId: window.playerId,
        at: clock.now(),
        timeoutMs: window.unoPending
          ? unoPendingWindowTimeoutMs
          : jumpInWindowTimeoutMs,
      };
    }
    const opened = room.responseWindow;
    const delayMs = Math.max(0, opened.at + opened.timeoutMs - clock.now());
    room.cancelWindowTimer = clock.setTimeout(() => {
      // 窗口到期结算的任何异常都不允许冒出定时器：吞掉并记录，
      // 对局留在当前状态，等回合超时等其它兜底路径处理
      try {
        expireResponseWindowAndBroadcast(room);
      } catch (error) {
        console.error("响应窗口到期结算失败", error);
      }
    }, delayMs);
  }

  /** 响应窗口到点：调规则引擎的到期结算并走 commitAction 的同一路径广播 */
  function expireResponseWindowAndBroadcast(room: Room): void {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    const view = firstPlayerView(room);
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
  function firstPlayerView(room: Room): MatchView | undefined {
    const match = room.match;
    const viewer = room.players[0];
    if (match === undefined || viewer === undefined) {
      return undefined;
    }
    return getView(match, viewer.playerId);
  }

  /**
   * 每次对局状态变化（或成员在线状态变化）后给需要自动行动的座位排定时器，
   * 到点走和真人完全相同的提交路径。非窗口阶段轮到 AI 或断线真人时排一个；
   * 响应窗口里出牌者和其余玩家都可能有动作（报 UNO、跳牌、抓 UNO），
   * 给策略此刻有动作要做的每个 AI/断线真人各排一个。
   * 在线真人、对局已结束或房间不在对局中时不排。
   */
  function scheduleAutoActionIfNeeded(room: Room): void {
    cancelAutoActionTimers(room);
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    const viewer = room.players[0];
    if (viewer === undefined) {
      return;
    }
    const view = getView(match, viewer.playerId);
    if (view.phase === "finished") {
      return;
    }
    if (view.phase === "response_window") {
      for (const player of room.players) {
        if (!player.isAi && player.session !== undefined) {
          // 在线真人自己行动
          continue;
        }
        const delayMs = windowAutoActionDelayMs(room, player, match);
        if (delayMs === undefined) {
          // 策略没有要做的动作（例如已报过 UNO 的出牌者）：不排
          continue;
        }
        scheduleAutoAction(room, player, delayMs);
      }
      return;
    }
    const current = room.players.find(
      (player) => player.playerId === view.currentPlayerId,
    );
    if (current === undefined) {
      return;
    }
    if (!current.isAi && current.session !== undefined) {
      return;
    }
    scheduleAutoAction(room, current, autoActionDelayMs);
  }

  /**
   * 给一个座位排一个自动行动定时器；到点的异常防护和失败重试见 runAutoAction。
   * 失败后的那次重试也登记在这里（isRetry 为 true），状态变化时一并取消。
   */
  function scheduleAutoAction(
    room: Room,
    player: RoomPlayer,
    delayMs: number,
    isRetry = false,
  ): void {
    room.autoActionTimers.push({
      player,
      isRetry: isRetry || undefined,
      cancel: clock.setTimeout(() => {
        runAutoAction(room, player, isRetry);
      }, delayMs),
    });
  }

  /**
   * 响应窗口里一个自动行动座位的延迟，按策略此刻会给出的动作区分：
   * 报 UNO 立刻（aiCallUnoDelayMs）；跳牌的目标时刻以开窗那一刻
   * （room.responseWindow.at）加 aiJumpInMinDelayMs 到 aiJumpInMaxDelayMs
   * 之间注入随机源的值起算，重排时只把延迟收缩为 max(0, 目标时刻 − now)，
   * 不从重排时刻重新起算；抓 UNO 排到窗口打开后的第 aiCatchUnoAtMs 毫秒
   * （窗口已开了一阵时用 max(0, …) 补抓）。
   * 策略没事可做（例如已报过 UNO 的出牌者、换牌窗口）返回 undefined。
   * 窗口阶段的策略不消耗随机数，这里提前问一遍策略不影响后续的随机序列；
   * 到点后 runAutoAction 还会重新问一遍，状态没变时答案一致。
   */
  function windowAutoActionDelayMs(
    room: Room,
    player: RoomPlayer,
    match: Match,
  ): number | undefined {
    const view = getView(match, player.playerId);
    const chosen = chooseAiAction(view, random);
    if (chosen === null) {
      return undefined;
    }
    const openedAt = room.responseWindow?.at ?? clock.now();
    if (chosen.type === "call_uno") {
      return aiCallUnoDelayMs;
    }
    if (chosen.type === "play") {
      const jumpDelayMs =
        aiJumpInMinDelayMs +
        random.nextInt(aiJumpInMaxDelayMs - aiJumpInMinDelayMs);
      return Math.max(0, openedAt + jumpDelayMs - clock.now());
    }
    if (chosen.type === "catch_uno") {
      return Math.max(0, aiCatchUnoAtMs - (clock.now() - openedAt));
    }
    return autoActionDelayMs;
  }

  /**
   * 自动行动失败（回调抛异常，或轮到该座位行动而策略返回 null）后的处理：
   * 第一次失败排一次 1 秒后的重试；重试仍失败就按阶段回退，保证对局不卡死。
   * 异常本身已在 runAutoAction 里记过日志，这里不再重复记。
   */
  function handleAutoActionFailure(
    room: Room,
    player: RoomPlayer,
    isRetry: boolean,
  ): void {
    if (isRetry) {
      runAutoActionFallback(room, player);
      return;
    }
    scheduleAutoAction(room, player, AUTO_ACTION_RETRY_DELAY_MS, true);
  }

  /**
   * 自动行动的回退：按当前阶段提交最保守的动作（规格超时表的默认动作和
   * 规则引擎的自动选择）。策略动作被规则引擎拒绝、或失败重试仍不成功时走
   * 这里。响应窗口不回退——窗口里的可选动作不发生即视为放弃，由窗口计时
   * 兜底；其余阶段提交失败（例如回退动作同样被拒）就保持当前状态。
   */
  function runAutoActionFallback(room: Room, player: RoomPlayer): void {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    const view = getView(match, player.playerId);
    if (view.phase === "awaiting_play") {
      commitAction(room, player.playerId, { type: "draw" });
      return;
    }
    if (view.phase === "awaiting_play_drawn") {
      commitAction(room, player.playerId, { type: "keep_drawn" });
      return;
    }
    if (view.phase === "awaiting_choice") {
      // 选颜色按 AI 的规则（手里最多的颜色）；7/0 换牌按规则引擎的自动选择
      //（手牌最少的其他玩家，并列取座位靠前）
      if (view.pendingChoice?.kind === "swap_target") {
        commitAction(room, player.playerId, {
          type: "choose_swap_target",
          targetPlayerId: pickAutoSwapTarget(match, player.playerId),
        });
        return;
      }
      commitAction(room, player.playerId, {
        type: "choose_color",
        color: pickAutoColor(match, player.playerId),
      });
      return;
    }
    if (view.phase === "awaiting_draw_response") {
      commitAction(room, player.playerId, { type: "accept_draw" });
      return;
    }
    // 响应窗口和已结束：不回退
  }

  /**
   * 自动行动到点：按 AI 贪心策略（AI 座位和托管的断线真人同一套）决定动作
   * 并提交，commitAction 里接着重排下一位。整段包了异常防护：定时器回调的
   * 任何异常都不冒出定时器，记 console.error（带房间码）后按失败处理。
   * 策略返回 null：响应窗口里没有需要做的事是正常情况，什么都不做；其余
   * 阶段轮到他行动却没有动作属于异常，按失败走重试/回退。
   * 策略给出的动作被规则引擎拒绝（不应该发生）时：先按阶段回退提交最保守
   * 的动作，之后才调用 onAutoActionRejected（单独包 try/catch，回调抛异常
   * 不影响已经落地的回退）。
   */
  function runAutoAction(
    room: Room,
    player: RoomPlayer,
    isRetry: boolean,
  ): void {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return;
    }
    try {
      const view = getView(match, player.playerId);
      if (view.phase === "finished") {
        return;
      }
      const chosen = chooseAiAction(view, random);
      if (chosen === null) {
        if (view.phase === "response_window") {
          // 窗口里不能跳也不能抓（例如已报过 UNO）：没有要做的动作
          return;
        }
        console.error(
          `[uno-server] 房间 ${room.code} 的自动行动没有给出动作（策略返回 null）`,
        );
        handleAutoActionFailure(room, player, isRetry);
        return;
      }
      const result = commitAction(room, player.playerId, chosen);
      if (!result.ok) {
        runAutoActionFallback(room, player);
        try {
          onAutoActionRejected(player.playerId, chosen, result.reason);
        } catch (error) {
          console.error(
            `[uno-server] 房间 ${room.code} 的 onAutoActionRejected 回调抛出异常`,
            error,
          );
        }
      }
    } catch (error) {
      console.error(
        `[uno-server] 房间 ${room.code} 的自动行动定时器回调抛出异常`,
        error,
      );
      handleAutoActionFailure(room, player, isRetry);
    }
  }

  /** 轮到的座位是否由期限计时：必须是轮到的在线真人，且房间里有至少 2 名真人 */
  function turnDeadlineEligible(
    room: Room,
    current: RoomPlayer | undefined,
  ): current is RoomPlayer {
    return (
      current !== undefined &&
      !current.isAi &&
      current.session !== undefined &&
      room.players.filter((player) => !player.isAi).length >= 2
    );
  }

  /**
   * 按当前的期限记录排定时器；记录缺失或已因超时代作过（中间快照不再
   * 计时）就不排。同一房间同一时间至多一个期限定时器。
   */
  function armTurnDeadlineTimer(room: Room, current: RoomPlayer): void {
    if (room.turnDeadline === undefined || room.turnDeadline.actedOnTimeout) {
      return;
    }
    const deadlineAt = room.turnDeadline.at;
    room.cancelTurnDeadlineTimer = clock.setTimeout(() => {
      // 定时器回调的异常防护：期限代作失败不允许带崩整个服务器进程
      try {
        runTurnDeadline(room, current, deadlineAt);
      } catch (error) {
        console.error(
          `[uno-server] 房间 ${room.code} 的回合期限定时器回调抛出异常`,
          error,
        );
      }
    }, deadlineAt - clock.now());
  }

  /** 开一个新期限：从当前时刻起算 turnTimerMs */
  function startTurnDeadline(room: Room, current: RoomPlayer): void {
    room.turnDeadline = {
      playerId: current.playerId,
      at: clock.now() + turnTimerMs,
      actedOnTimeout: false,
    };
  }

  /**
   * 回合计时：一个回合一个期限，从该玩家可以行动时开始（规格 217 行）。
   * 轮到在线真人、且房间里的真人（含断线但座位保留的）达到 2 名时才计时。
   * 「新回合」是「进入等待出牌阶段」这个事件——动作、开局、响应窗口到期
   * 结算、选色（含超时后按 AI 规则的自动选色）之后进入等待出牌，都从这个
   * 时刻起算一个新的 30 秒期限（规格：同一玩家连着行动两个回合时，期限
   * 不沿用上一回合的）；进入其余限时阶段（等待出摸到的牌、等待选择、等待
   * 摸牌回应）是同一回合的延续，期限保持不变。到点已代为行动过的回合不再
   * 重新计时（超时代摸后的放弃出牌紧跟着发生，不另给 30 秒）。
   * 单人加 AI 不计时；AI 和断线真人由自动行动接管，不排期限。
   * 每次先取消旧的定时器再判断，同一房间同一时间至多一个期限定时器。
   */
  function scheduleTurnDeadlineIfNeeded(room: Room): void {
    room.cancelTurnDeadlineTimer();
    const current = currentTurnPlayer(room);
    if (!turnDeadlineEligible(room, current)) {
      // 不计时：清掉上一回合可能残留的期限记录
      room.turnDeadline = undefined;
      return;
    }
    const phase = firstPlayerView(room)?.phase;
    if (
      phase === "awaiting_play" ||
      room.turnDeadline === undefined ||
      room.turnDeadline.playerId !== current.playerId
    ) {
      startTurnDeadline(room, current);
    }
    armTurnDeadlineTimer(room, current);
  }

  /**
   * 断线后重评：断线不是新回合，轮到的仍是在线真人就保留他原有的期限
   * （缺记录或记录属于别人时从现在起算一个，不应发生）；轮到的是断线
   * 座位就清掉期限，由自动行动接管。
   */
  function reevaluateTurnDeadlineOnDisconnect(room: Room): void {
    room.cancelTurnDeadlineTimer();
    const current = currentTurnPlayer(room);
    if (!turnDeadlineEligible(room, current)) {
      room.turnDeadline = undefined;
      return;
    }
    if (
      room.turnDeadline === undefined ||
      room.turnDeadline.playerId !== current.playerId
    ) {
      startTurnDeadline(room, current);
    }
    armTurnDeadlineTimer(room, current);
  }

  /**
   * 重连后（规格 223 到 227 行：四个限时阶段都受 30 秒期限约束）：轮到
   * 这个真人就从重连时刻起给他排一个新的 30 秒期限——断线期间他的期限
   * 已被清掉交给托管，收回了控制权就要重新计时；轮到别人时期限原样保留。
   */
  function resumeTurnDeadlineOnReconnect(room: Room, player: RoomPlayer): void {
    const current = currentTurnPlayer(room);
    if (current !== player) {
      return;
    }
    room.cancelTurnDeadlineTimer();
    if (!turnDeadlineEligible(room, current)) {
      room.turnDeadline = undefined;
      return;
    }
    startTurnDeadline(room, current);
    armTurnDeadlineTimer(room, current);
  }

  /** 轮到谁：对局不在进行中、已结束或座位不存在时是 undefined */
  function currentTurnPlayer(room: Room): RoomPlayer | undefined {
    const match = room.match;
    if (room.state !== "match" || match === undefined) {
      return undefined;
    }
    const viewer = room.players[0];
    if (viewer === undefined) {
      return undefined;
    }
    const view = getView(match, viewer.playerId);
    // 响应窗口不计时：期限在窗口结束、下一位玩家可以行动之后才开始
    if (view.phase === "finished" || view.phase === "response_window") {
      return undefined;
    }
    return room.players.find(
      (player) => player.playerId === view.currentPlayerId,
    );
  }

  /** 回合期限到点：按当前阶段代为提交，走和真人完全相同的提交路径 */
  function runTurnDeadline(
    room: Room,
    player: RoomPlayer,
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
    const view = getView(match, player.playerId);
    if (view.phase === "awaiting_play") {
      // 等待出牌超时：代为摸一张；摸到能出的牌也不出，紧接着放弃出牌
      const result = commitAction(room, player.playerId, { type: "draw" });
      const after =
        result.ok && room.match !== undefined
          ? getView(room.match, player.playerId)
          : undefined;
      if (after?.phase === "awaiting_play_drawn") {
        commitAction(room, player.playerId, { type: "keep_drawn" });
      }
      return;
    }
    if (view.phase === "awaiting_play_drawn") {
      commitAction(room, player.playerId, { type: "keep_drawn" });
      return;
    }
    if (view.phase === "awaiting_choice") {
      // 按等待的东西分流：选颜色按 AI 的规则（手里最多的颜色，平局按固定
      // 顺序）；7/0 换牌选对象选手牌最少的其他玩家
      if (view.pendingChoice?.kind === "swap_target") {
        commitAction(room, player.playerId, {
          type: "choose_swap_target",
          targetPlayerId: pickAutoSwapTarget(match, player.playerId),
        });
        return;
      }
      commitAction(room, player.playerId, {
        type: "choose_color",
        color: pickAutoColor(match, player.playerId),
      });
      return;
    }
    if (view.phase === "awaiting_draw_response") {
      commitAction(room, player.playerId, { type: "accept_draw" });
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
    const player = room.players.find((current) => current.session === session);
    if (player === undefined) {
      sendError(
        session,
        ERROR_CODES.ILLEGAL_ACTION,
        ILLEGAL_ACTION_TEXTS.wrong_phase,
      );
      return;
    }
    const result = commitAction(room, player.playerId, action);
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
    const host = room.players.find(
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
    // 对局清掉，回合期限与响应窗口的定时器随之作废；遗留的自动行动
    // 定时器一并取消（到期也不会再有对局可行动）
    cancelAutoActionTimers(room);
    room.cancelTurnDeadlineTimer();
    room.cancelWindowTimer();
    room.turnDeadline = undefined;
    room.responseWindow = undefined;
    // 对局的事件队列随对局一起清掉，下一局从开局事件重新开始
    for (const player of room.players) {
      player.pendingEvents = [];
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
    const host = room.players.find(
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
