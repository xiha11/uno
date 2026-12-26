import {
  ERROR_CODES,
  decodeClientMessage,
  encodeServerMessage,
  type ClientMessage,
  type IllegalActionReason,
  type MatchAction,
  type ServerMessage,
} from "@uno/shared";
import { createRoomRegistry, INVALID_MESSAGE_TEXT } from "./rooms.js";
import { realRandomSource, type RandomSource } from "./random.js";

// 服务器协议的核心：与传输方式无关。
// ws 适配器（ws.ts）把真实连接转成 Connection 交给它；测试里的假客户端
// （testing.ts）实现同一个接口，协议测试不占真实网络端口。

/** 一条已建立的连接；实现只要求能发文本和主动关闭 */
export interface Connection {
  send(text: string): void;
  close(): void;
}

/** 每条连接的入站事件处理器 */
export interface ConnectionHandler {
  onMessage(text: string): void;
  onClose(): void;
}

/** 一条连接对应的会话：房间等业务模块通过它给客户端发消息、按需关闭连接 */
export interface Session {
  send(message: ServerMessage): void;
  /** 服务器主动关闭这条连接（例如同一座位被新连接接管时挤掉旧连接） */
  close(): void;
}

/** 时间来源：now 读当前时刻，setTimeout 排一个可取消的定时器 */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): () => void;
}

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout(fn, ms) {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
};

export interface RateLimitOptions {
  /** 令牌桶容量，即瞬时可发的最大条数 */
  capacity: number;
  /** 每秒补充的令牌数 */
  refillPerSecond: number;
}

export interface ProtocolServerOptions {
  /** 超过这么久没收到任何消息就断开连接 */
  heartbeatTimeoutMs?: number;
  /** 入站消息令牌桶 */
  rateLimit?: RateLimitOptions;
  clock?: Clock;
  /** 随机源：生成房间码、凭据、随机昵称；注入方式和 clock 一样 */
  random?: RandomSource;
  /** AI 和托管断线真人的自动行动延迟；不传用 rooms.ts 的 AUTO_ACTION_DELAY_MS */
  autoActionDelayMs?: number;
  /** AI 报 UNO 的延迟；不传用 rooms.ts 的 AI_CALL_UNO_DELAY_MS */
  aiCallUnoDelayMs?: number;
  /** AI 抓 UNO 的时间点（窗口打开后第几毫秒）；不传用 rooms.ts 的 AI_CATCH_UNO_AT_MS */
  aiCatchUnoAtMs?: number;
  /** AI 跳牌延迟的下界；不传用 rooms.ts 的 AI_JUMP_IN_MIN_DELAY_MS */
  aiJumpInMinDelayMs?: number;
  /** AI 跳牌延迟的上界（不含）；不传用 rooms.ts 的 AI_JUMP_IN_MAX_DELAY_MS */
  aiJumpInMaxDelayMs?: number;
  /** 回合计时的期限时长；不传用 rooms.ts 的 TURN_TIMER_MS */
  turnTimerMs?: number;
  /**
   * 大厅和结算断线座位的保留时长（对局中断线房主的转移时限同用这一个）；
   * 不传用 rooms.ts 的 LOBBY_DISCONNECT_GRACE_MS
   */
  lobbyDisconnectGraceMs?: number;
  /** 响应窗口（有 UNO 要报）的时长；不传用 rooms.ts 的 UNO_PENDING_WINDOW_TIMEOUT_MS */
  unoPendingWindowTimeoutMs?: number;
  /** 跳牌窗口（没有 UNO 要报）的时长；不传用 rooms.ts 的 JUMP_IN_WINDOW_TIMEOUT_MS */
  jumpInWindowTimeoutMs?: number;
  /** 自动行动的策略动作被规则引擎拒绝时的回调；不传什么都不做（见 rooms.ts） */
  onAutoActionRejected?: (
    playerId: string,
    action: MatchAction,
    reason: IllegalActionReason,
  ) => void;
}

export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 30_000;
export const DEFAULT_RATE_LIMIT: RateLimitOptions = {
  capacity: 20,
  refillPerSecond: 10,
};

// 限速错误最多每秒一条，避免被刷屏
const RATE_LIMIT_ERROR_INTERVAL_MS = 1_000;
/** 非法消息的固定文案（定义在 rooms.ts）；ws 适配器兜底时也用它，这里转发导出 */
export { INVALID_MESSAGE_TEXT };
const RATE_LIMITED_TEXT = "发送过快，该消息已被丢弃";

export function createProtocolServer(options: ProtocolServerOptions = {}) {
  const heartbeatTimeoutMs =
    options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
  const rateLimit = options.rateLimit ?? DEFAULT_RATE_LIMIT;
  const clock = options.clock ?? realClock;
  const random = options.random ?? realRandomSource;

  // 房间等业务模块只依赖会话接口。通路层负责心跳、限速和解码，
  // 解码成功的消息在 dispatchMessage 里按 type 分发出去。
  const rooms = createRoomRegistry({
    random,
    clock,
    autoActionDelayMs: options.autoActionDelayMs,
    aiCallUnoDelayMs: options.aiCallUnoDelayMs,
    aiCatchUnoAtMs: options.aiCatchUnoAtMs,
    aiJumpInMinDelayMs: options.aiJumpInMinDelayMs,
    aiJumpInMaxDelayMs: options.aiJumpInMaxDelayMs,
    turnTimerMs: options.turnTimerMs,
    lobbyDisconnectGraceMs: options.lobbyDisconnectGraceMs,
    unoPendingWindowTimeoutMs: options.unoPendingWindowTimeoutMs,
    jumpInWindowTimeoutMs: options.jumpInWindowTimeoutMs,
    onAutoActionRejected: options.onAutoActionRejected,
  });

  return {
    accept(connection: Connection): ConnectionHandler {
      let tokens = rateLimit.capacity;
      let lastRefillAt = clock.now();
      let lastRateLimitErrorAt = Number.NEGATIVE_INFINITY;
      let cancelHeartbeatTimeout = scheduleHeartbeatTimeout();

      function scheduleHeartbeatTimeout(): () => void {
        return clock.setTimeout(() => connection.close(), heartbeatTimeoutMs);
      }

      function resetHeartbeatTimeout(): void {
        cancelHeartbeatTimeout();
        cancelHeartbeatTimeout = scheduleHeartbeatTimeout();
      }

      function refill(now: number): void {
        const gained =
          ((now - lastRefillAt) / 1_000) * rateLimit.refillPerSecond;
        if (gained > 0) {
          tokens = Math.min(rateLimit.capacity, tokens + gained);
          lastRefillAt = now;
        }
      }

      function send(message: ServerMessage): void {
        connection.send(encodeServerMessage(message));
      }

      // 服务器主动关闭（挤下线等）：关闭后这条连接发来的任何消息都不再处理，
      // 真实链路里关闭握手完成前可能还有在途消息，按「没加入房间」兜住
      let closedByServer = false;

      // 每条连接对应一个会话对象：业务模块拿着它发消息、关连接、记座位绑定
      const session: Session = {
        send,
        close() {
          closedByServer = true;
          connection.close();
        },
      };

      function dispatchMessage(message: ClientMessage): void {
        // heartbeat 属于通路层；其余消息交给业务模块按 type 分发
        if (message.type === "heartbeat") {
          send({ type: "heartbeat_ack" });
          return;
        }
        rooms.handleMessage(message, session);
      }

      return {
        onMessage(text) {
          // 已被服务器关闭的连接：任何后续消息一律忽略，不再触碰房间状态
          if (closedByServer) {
            return;
          }
          // 超时按「最后一条消息」计，无论内容是否合法
          resetHeartbeatTimeout();
          const now = clock.now();
          refill(now);
          if (tokens < 1) {
            if (now - lastRateLimitErrorAt >= RATE_LIMIT_ERROR_INTERVAL_MS) {
              lastRateLimitErrorAt = now;
              send({
                type: "error",
                code: ERROR_CODES.RATE_LIMITED,
                message: RATE_LIMITED_TEXT,
              });
            }
            return;
          }
          tokens -= 1;
          const result = decodeClientMessage(text);
          if (!result.ok) {
            send({
              type: "error",
              code: ERROR_CODES.INVALID_MESSAGE,
              message: INVALID_MESSAGE_TEXT,
            });
            return;
          }
          dispatchMessage(result.message);
        },
        onClose() {
          cancelHeartbeatTimeout();
          // 连接关闭分流见 rooms.ts 的 handleClose：对局中断线立即托管；
          // 大厅和结算里断线座位保留 60 秒，到期才移出
          rooms.handleClose(session);
        },
      };
    },
  };
}
