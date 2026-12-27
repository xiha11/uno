import type {
  ClientMessage,
  IllegalActionReason,
  MatchAction,
} from "@uno/shared";
import type { Clock, Session } from "./connection.js";
import type { RandomSource } from "./random.js";
import { scheduleAutoActionIfNeeded } from "./rooms/autoAction.js";
import {
  handleMatchAction,
  handleRematch,
  handleStartMatch,
} from "./rooms/matchEntry.js";
import {
  handleAddAi,
  handleCreateRoom,
  handleJoinRoom,
  handleLeaveRoom,
  handleRemoveSeat,
  handleSetHouseRules,
} from "./rooms/membership.js";
import {
  handleDisconnectDuringMatch,
  handleDisconnectOutsideMatch,
  handleReconnect,
} from "./rooms/presence.js";
import { scheduleWindowTimerIfNeeded } from "./rooms/responseWindow.js";
import type { Room, RoomContext } from "./rooms/roomTypes.js";
import { scheduleTurnDeadline } from "./rooms/turnDeadline.js";

// 房间：建房、加入、离开、移除座位、房主转移、断线、空闲过期删除。
// 房间逻辑独立于通路（connection.ts）：createProtocolServer 调用
// createRoomRegistry，把解码后的客户端消息和连接关闭事件交给注册表。
// rooms.ts 装配 RoomContext、保留入口分发；建房加入等九个消息处理已拆到
// rooms/membership.ts 与 rooms/matchEntry.ts，定时器、对局、断线、生命
// 周期等在 rooms/ 目录的其余子模块。

// 空闲过期的时长定义在 rooms/lifecycle.ts（touchRoom 用它排定时器）；
// rooms-hardening.test.ts 直接从这里导入，保持再导出。
export { ROOM_IDLE_EXPIRE_MS } from "./rooms/lifecycle.js";

// 非法消息的固定文案定义在 rooms/roomTypes.ts（membership 的建房加入在
// 用）；通路层（connection.ts、ws.ts）的解码兜底从这里导入，保持再导出。
export { INVALID_MESSAGE_TEXT } from "./rooms/roomTypes.js";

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
    // 注入函数：afterMatchChange 是这里的本地组合，供 roomMatch 反向调用；
    // 自动行动与回合期限的重排实现在子模块，经这里注入给 presence 的
    // 断线/重连路径（它们依赖 roomMatch，roomMatch 依赖 presence 的断线
    // 保留，直接 import 会成环）
    afterMatchChange,
    scheduleAutoActionIfNeeded: (room) => scheduleAutoActionIfNeeded(ctx, room),
    scheduleTurnDeadline: (room, policy, player) =>
      scheduleTurnDeadline(ctx, room, policy, player),
  };

  /** 生成全局唯一的玩家 id：注册表级的序号计数器 */
  function newPlayerId(): string {
    nextPlayerNumber += 1;
    return `p${nextPlayerNumber}`;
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

  return {
    handleMessage(message, session) {
      switch (message.type) {
        case "create_room":
          handleCreateRoom(ctx, message, session);
          return;
        case "join_room":
          handleJoinRoom(ctx, message, session);
          return;
        case "reconnect":
          handleReconnect(ctx, message, session);
          return;
        case "leave_room":
          handleLeaveRoom(ctx, session);
          return;
        case "remove_seat":
          handleRemoveSeat(ctx, message, session);
          return;
        case "add_ai":
          handleAddAi(ctx, session);
          return;
        case "start_match":
          handleStartMatch(ctx, session);
          return;
        case "rematch":
          handleRematch(ctx, session);
          return;
        case "set_house_rules":
          handleSetHouseRules(ctx, message, session);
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
          handleMatchAction(ctx, session, message);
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
