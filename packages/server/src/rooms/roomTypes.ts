import type {
  HouseRules,
  IllegalActionReason,
  Match,
  MatchAction,
  MatchEvent,
  RoomState,
} from "@uno/shared";
import type { Clock, Session } from "../connection.js";
import type { RandomSource } from "../random.js";

// 房间模块的类型与注册表级共享状态。rooms.ts（组合根）装配 RoomContext，
// 其余子模块以 ctx 或 room 为第一个参数，只依赖这里声明的形状。

export interface RoomPlayer {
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
   * 自上次随快照下发给这位玩家以来积攒的对局事件；每次广播随各自的快照带走
   * 并清空。重连的第一份快照不带旧事件（断线期间的积攒随重连清掉，界面以
   * 完整快照为准），其余真人在下次广播里拿到各自的积压。
   */
  pendingEvents: MatchEvent[];
}

/** 断线相关定时器的用途：大厅/结算的座位保留，对局中断线房主的转移 */
export type DisconnectTimerKind = "lobby_grace" | "host_transfer";

export interface Room {
  code: string;
  state: RoomState;
  hostPlayerId: string;
  /** 座位按加入顺序排列 */
  players: RoomPlayer[];
  houseRules: HouseRules;
  /** AI 昵称序号：房间级计数器，只增不减，保证同一房间里 AI 不重名 */
  nextAiNumber: number;
  /** 进行中的对局；房间状态是 "match" 或 "result" 时存在，玩家与开局时的座位一一对应 */
  match?: Match;
  /** 空闲过期定时器的取消函数；每次真人操作重排 */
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

/** 什么时候开新期限：三种排期限的调用点只在这一处不同 */
export type TurnDeadlinePolicy = "new_turn" | "keep" | "restart";

// 协议错误文案。跨模块使用的归拢到这里（INVALID_MESSAGE_TEXT 由 rooms.ts
// 再导出给通路层）；只对局入口用的文案是 membership.ts / matchEntry.ts
// 的私有常量，不归拢。

/** 非法消息的固定文案；通路层（connection.ts、ws.ts）的解码兜底也用它 */
export const INVALID_MESSAGE_TEXT = "消息格式不正确，已被拒绝";
export const ROOM_NOT_FOUND_TEXT = "房间码不存在，请检查后重试";
export const ROOM_EXPIRED_TEXT = "房间因长时间空闲已关闭";
export const ALREADY_IN_ROOM_TEXT = "你已经在房间里了，请先离开当前房间";

// 各时长的默认值：RoomRegistryOptions 不传对应选项时由组合根采用；
// rooms.ts 从这里再导出，保持原有的导入路径。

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

/**
 * 注册表级的共享状态，rooms 拆分后各子模块导出函数的第一个参数：
 * 两个 Map、随机源、时钟、各时长配置、自动行动被拒回调与玩家 id 生成；
 * 之后按需追加注入函数（组合根用 rooms.ts 里的本地函数填）。子模块不得
 * 有模块级的可变状态，可变状态只在这两个 Map 和 Room 的字段上。
 */
export interface RoomContext {
  /** 全部房间，按房间码索引 */
  rooms: Map<string, Room>;
  /** 连接与房间的反查：一条连接同一时间至多在一个房间里 */
  sessionRooms: Map<Session, Room>;
  random: RandomSource;
  clock: Clock;
  /** 生成全局唯一的玩家 id（注册表级的序号计数器） */
  newPlayerId(): string;
  /** 自动行动延迟（等待出牌等非窗口动作） */
  autoActionDelayMs: number;
  /** AI 报 UNO 的延迟 */
  aiCallUnoDelayMs: number;
  /** AI 抓 UNO 的时间点（窗口打开后第几毫秒） */
  aiCatchUnoAtMs: number;
  /** AI 跳牌延迟的下界 */
  aiJumpInMinDelayMs: number;
  /** AI 跳牌延迟的上界（不含） */
  aiJumpInMaxDelayMs: number;
  /** 回合计时的期限时长 */
  turnTimerMs: number;
  /** 大厅和结算断线座位的保留时长（对局中断线房主的转移时限同用这一个） */
  lobbyDisconnectGraceMs: number;
  /** 响应窗口（有 UNO 要报）的时长 */
  unoPendingWindowTimeoutMs: number;
  /** 跳牌窗口（没有 UNO 要报）的时长 */
  jumpInWindowTimeoutMs: number;
  /**
   * 自动行动（AI 座位、托管断线真人）的策略动作被规则引擎拒绝时的回调；
   * 默认回调打 console.error，测试注入它来断言或让它抛异常。
   */
  onAutoActionRejected: (
    playerId: string,
    action: MatchAction,
    reason: IllegalActionReason,
  ) => void;
  /**
   * 每次对局状态变化落账之后的重排（响应窗口、自动行动、回合期限），
   * 由组合根注入；这三个函数反过来依赖 roomMatch 的提交路径，
   * roomMatch 不能直接 import 它们。
   */
  afterMatchChange(room: Room): void;
  /**
   * 对局状态变化（或玩家在线状态变化）后给需要自动行动的座位重排定时器，
   * 实现在 autoAction.ts，由组合根注入：autoAction 依赖 roomMatch，
   * roomMatch 依赖 presence（给断线真人排保留），presence 直接 import
   * 会成环。
   */
  scheduleAutoActionIfNeeded(room: Room): void;
  /**
   * 回合期限的排期（policy：状态变化后开新期限、断线后重评、重连后重启），
   * 实现在 turnDeadline.ts，由组合根注入，理由同上。
   */
  scheduleTurnDeadline(
    room: Room,
    policy: TurnDeadlinePolicy,
    player?: RoomPlayer,
  ): void;
}
