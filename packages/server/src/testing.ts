import {
  decodeServerMessage,
  encodeClientMessage,
  type ClientMessage,
  type ServerMessage,
} from "@uno/shared";
import {
  createProtocolServer,
  type Connection,
  type ConnectionHandler,
  type ProtocolServerOptions,
} from "./connection.js";
import type { RandomSource } from "./random.js";

// 协议测试工具：进程内启动服务器、内存假客户端、假时钟、假随机源。
// 之后所有协议测试都从这里建服务器，不占真实网络端口。

interface TimerEntry {
  id: number;
  at: number;
  fn: () => void;
}

export interface FakeClock {
  now(): number;
  /** 把时钟向前拨 ms 毫秒，沿途到期的定时器按到期顺序触发 */
  advance(ms: number): void;
  /** 排一个可取消的定时器（Clock 接口的假实现） */
  setTimeout(fn: () => void, ms: number): () => void;
}

export function createFakeClock(startAt = 0): FakeClock {
  let now = startAt;
  let nextId = 0;
  const timers = new Map<number, TimerEntry>();

  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { id, at: now + ms, fn });
      return () => {
        timers.delete(id);
      };
    },
    advance(ms) {
      const target = now + ms;
      // 循环收集：回调里可能新排定时器或取消别的定时器
      for (;;) {
        const due = [...timers.values()]
          .filter((timer) => timer.at <= target)
          .sort((a, b) => a.at - b.at || a.id - b.id);
        if (due.length === 0) {
          break;
        }
        for (const timer of due) {
          // 到期快照里同批靠后的定时器，可能已被前面回调取消：触发前确认仍在
          if (!timers.has(timer.id)) {
            continue;
          }
          timers.delete(timer.id);
          now = Math.max(now, timer.at);
          timer.fn();
        }
      }
      now = target;
    },
  };
}

/**
 * 确定性的假随机源：同一种子产生同一序列，测试据此断言可复现的房间码和凭据。
 * 内部用 mulberry32 伪随机；上界契约与真随机源一致。
 */
export function createFakeRandomSource(seed = 1): RandomSource {
  let state = seed >>> 0;
  return {
    nextInt(maxExclusive) {
      if (
        !Number.isInteger(maxExclusive) ||
        maxExclusive < 1 ||
        maxExclusive > 2 ** 48
      ) {
        throw new Error(`假随机源上界无效：${maxExclusive}`);
      }
      state = (state + 0x6d2b79f5) | 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      const unit = ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
      return Math.min(maxExclusive - 1, Math.floor(unit * maxExclusive));
    },
  };
}

export interface FakeClient {
  /** 连接是否仍然打开（无论被哪一方关闭） */
  readonly isOpen: boolean;
  /** 是否被服务器关闭（对照 close() 的客户端主动断开） */
  readonly closedByServer: boolean;
  /** 发一条合法的客户端消息（走真实的编码路径） */
  send(message: ClientMessage): void;
  /** 发一段原始文本，用来测非法消息 */
  sendRaw(text: string): void;
  /**
   * 被服务器关闭后仍注入一条客户端消息：模拟关闭握手完成前
   * 旧连接发来的在途消息；服务器应当按「没加入房间」处理它
   */
  sendAfterServerClose(message: ClientMessage): void;
  /** 取走自上次调用以来收到的服务器消息（已解码），并清空队列 */
  receive(): ServerMessage[];
  /** 客户端主动断开 */
  close(): void;
}

export interface TestServer {
  /** 建一条新的进程内连接 */
  connect(): FakeClient;
  /** 关闭所有还开着的连接 */
  close(): void;
}

export function createTestServer(
  options: ProtocolServerOptions = {},
): TestServer {
  const protocolServer = createProtocolServer(options);
  const clients: FakeClientImpl[] = [];

  return {
    connect() {
      const client = new FakeClientImpl(protocolServer);
      clients.push(client);
      return client;
    },
    close() {
      for (const client of clients) {
        client.close();
      }
    },
  };
}

class FakeClientImpl implements FakeClient {
  readonly #connection: Connection;
  readonly #handler: ConnectionHandler;
  #isOpen = true;
  #closedByServer = false;
  #inbox: ServerMessage[] = [];

  constructor(protocolServer: ReturnType<typeof createProtocolServer>) {
    // 服务器经这个窄适配器看假连接：只能发文本和关闭
    this.#connection = {
      send: (text) => {
        this.deliver(text);
      },
      close: () => {
        this.markClosedByServer();
      },
    };
    this.#handler = protocolServer.accept(this.#connection);
  }

  get isOpen(): boolean {
    return this.#isOpen;
  }

  get closedByServer(): boolean {
    return this.#closedByServer;
  }

  send(message: ClientMessage): void {
    this.sendRaw(encodeClientMessage(message));
  }

  sendRaw(text: string): void {
    if (!this.#isOpen) {
      throw new Error("连接已关闭，不能再发送消息");
    }
    this.#handler.onMessage(text);
  }

  sendAfterServerClose(message: ClientMessage): void {
    this.#handler.onMessage(encodeClientMessage(message));
  }

  receive(): ServerMessage[] {
    const out = this.#inbox;
    this.#inbox = [];
    return out;
  }

  close(): void {
    if (!this.#isOpen) {
      return;
    }
    this.#isOpen = false;
    this.#handler.onClose();
  }

  private deliver(text: string): void {
    const result = decodeServerMessage(text);
    if (result.ok) {
      this.#inbox.push(result.message);
    }
  }

  private markClosedByServer(): void {
    if (!this.#isOpen) {
      return;
    }
    this.#isOpen = false;
    this.#closedByServer = true;
    this.#handler.onClose();
  }
}
