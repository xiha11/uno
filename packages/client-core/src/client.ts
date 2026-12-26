import {
  decodeServerMessage,
  encodeClientMessage,
  type ClientMessage,
  type ServerMessage,
} from "@uno/shared";
import type { Transport, TransportHandler } from "./transport.js";

// 无界面核心的连接管理：状态机、自动重连（指数退避）、心跳与消息收发，
// 全部建立在平台传输接口之上。时间与随机数可注入（见 testing.ts）。

// 所有目标平台（浏览器、Node、小游戏）都提供的全局定时器；类型在本包内窄化声明，
// 不引入任何平台的全局类型库。
declare function setTimeout(fn: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;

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

/** 连接状态：未连接、连接中、已连接、重连中 */
export type ConnectionStatus =
  "disconnected" | "connecting" | "connected" | "reconnecting";

export interface BackoffOptions {
  /** 首次重连间隔，之后每次翻倍 */
  initialMs?: number;
  /** 间隔上限 */
  maxMs?: number;
  /** 返回 0 到 1 之间的数，用来做随机抖动 */
  random?: () => number;
}

export interface UnoClientOptions {
  transport: Transport;
  clock?: Clock;
  /** 已连接时发心跳的间隔 */
  heartbeatIntervalMs?: number;
  backoff?: BackoffOptions;
}

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 10_000;
export const DEFAULT_BACKOFF_INITIAL_MS = 1_000;
export const DEFAULT_BACKOFF_MAX_MS = 30_000;

/** 无界面核心：连接管理与消息收发。建房、加入、对局等消息随后续任务接入。 */
export interface UnoClient {
  /** 开始连接并启用自动重连；重复调用没有副作用 */
  start(): void;
  /** 关闭连接并停止重连 */
  close(): void;
  getStatus(): ConnectionStatus;
  /** 订阅连接状态变化，返回取消订阅函数 */
  onStatusChange(listener: (status: ConnectionStatus) => void): () => void;
  /** 订阅重连成功（断线后从重连中回到已连接）；首次连接成功不通知，返回取消订阅函数 */
  onReconnected(listener: () => void): () => void;
  /** 发送一条客户端消息；未连接时丢弃 */
  send(message: ClientMessage): void;
  /** 订阅服务器消息（未按 type 注册处理器的消息都送到这里），返回取消订阅函数 */
  onMessage(listener: (message: ServerMessage) => void): () => void;
  /** 按 type 注册处理器（扩展点），注册后该类型消息不再进 onMessage */
  onMessageType<K extends ServerMessage["type"]>(
    type: K,
    handler: (message: Extract<ServerMessage, { type: K }>) => void,
  ): () => void;
}

export function createUnoClient(options: UnoClientOptions): UnoClient {
  const transport = options.transport;
  const clock = options.clock ?? realClock;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const backoff = options.backoff ?? {};
  const initialMs = backoff.initialMs ?? DEFAULT_BACKOFF_INITIAL_MS;
  const maxMs = backoff.maxMs ?? DEFAULT_BACKOFF_MAX_MS;
  const random = backoff.random ?? Math.random;

  let status: ConnectionStatus = "disconnected";
  let started = false;
  let reconnectAttempt = 0;
  let cancelHeartbeat: (() => void) | undefined;
  let cancelReconnectDelay: (() => void) | undefined;

  const statusListeners = new Set<(next: ConnectionStatus) => void>();
  const reconnectListeners = new Set<() => void>();
  const messageListeners = new Set<(message: ServerMessage) => void>();
  const typedHandlers = new Map<
    string,
    Set<(message: ServerMessage) => void>
  >();

  function setStatus(next: ConnectionStatus): void {
    if (next === status) {
      return;
    }
    status = next;
    for (const listener of statusListeners) {
      listener(next);
    }
  }

  function stopHeartbeat(): void {
    cancelHeartbeat?.();
    cancelHeartbeat = undefined;
  }

  function scheduleHeartbeat(): void {
    cancelHeartbeat = clock.setTimeout(() => {
      transport.send(encodeClientMessage({ type: "heartbeat" }));
      scheduleHeartbeat();
    }, heartbeatIntervalMs);
  }

  function dispatch(message: ServerMessage): void {
    const handlers = typedHandlers.get(message.type);
    if (handlers !== undefined) {
      for (const typedHandler of handlers) {
        typedHandler(message);
      }
      return;
    }
    for (const listener of messageListeners) {
      listener(message);
    }
  }

  function scheduleReconnect(): void {
    const base = Math.min(maxMs, initialMs * 2 ** reconnectAttempt);
    reconnectAttempt += 1;
    // 半幅抖动：实际间隔落在基准值的一半到基准值之间，撞上限时不超过 maxMs
    const delay = base * (0.5 + 0.5 * random());
    setStatus("reconnecting");
    cancelReconnectDelay = clock.setTimeout(() => {
      cancelReconnectDelay = undefined;
      transport.connect(handler);
    }, delay);
  }

  const handler: TransportHandler = {
    onOpen() {
      // 进入 onOpen 前的状态决定这是首次连接还是重连成功
      const isReconnect = status === "reconnecting";
      reconnectAttempt = 0;
      setStatus("connected");
      scheduleHeartbeat();
      if (isReconnect) {
        for (const listener of reconnectListeners) {
          listener();
        }
      }
    },
    onText(text) {
      // 结构不合法或类型未知的消息直接忽略，不影响连接
      const result = decodeServerMessage(text);
      if (result.ok) {
        dispatch(result.message);
      }
    },
    onClose() {
      stopHeartbeat();
      if (!started) {
        setStatus("disconnected");
        return;
      }
      scheduleReconnect();
    },
    onError() {
      // 出错不改变状态；由紧随其后的关闭事件驱动重连
    },
  };

  return {
    start() {
      if (started) {
        return;
      }
      started = true;
      reconnectAttempt = 0;
      setStatus("connecting");
      transport.connect(handler);
    },
    close() {
      if (!started) {
        return;
      }
      started = false;
      stopHeartbeat();
      cancelReconnectDelay?.();
      cancelReconnectDelay = undefined;
      transport.close();
      setStatus("disconnected");
    },
    getStatus: () => status,
    onStatusChange(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    onReconnected(listener) {
      reconnectListeners.add(listener);
      return () => {
        reconnectListeners.delete(listener);
      };
    },
    send(message) {
      if (status !== "connected") {
        return;
      }
      transport.send(encodeClientMessage(message));
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => {
        messageListeners.delete(listener);
      };
    },
    onMessageType(type, typedHandler) {
      let handlers = typedHandlers.get(type);
      if (handlers === undefined) {
        handlers = new Set();
        typedHandlers.set(type, handlers);
      }
      handlers.add(typedHandler as (message: ServerMessage) => void);
      return () => {
        handlers.delete(typedHandler as (message: ServerMessage) => void);
      };
    },
  };
}
