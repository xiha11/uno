import {
  ERROR_CODES,
  decodeClientMessage,
  encodeServerMessage,
  type ServerMessage,
} from "@uno/shared";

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
}

export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 30_000;
export const DEFAULT_RATE_LIMIT: RateLimitOptions = {
  capacity: 20,
  refillPerSecond: 10,
};

// 限速错误最多每秒一条，避免被刷屏
const RATE_LIMIT_ERROR_INTERVAL_MS = 1_000;
const INVALID_MESSAGE_TEXT = "消息格式不正确，已被拒绝";
const RATE_LIMITED_TEXT = "发送过快，该消息已被丢弃";

export function createProtocolServer(options: ProtocolServerOptions = {}) {
  const heartbeatTimeoutMs =
    options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
  const rateLimit = options.rateLimit ?? DEFAULT_RATE_LIMIT;
  const clock = options.clock ?? realClock;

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

      return {
        onMessage(text) {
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
          if (result.message.type === "heartbeat") {
            send({ type: "heartbeat_ack" });
          }
        },
        onClose() {
          cancelHeartbeatTimeout();
        },
      };
    },
  };
}
