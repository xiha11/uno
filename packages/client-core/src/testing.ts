import type { Transport, TransportHandler } from "./transport.js";

// 连接管理的测试工具：假时钟与假传输。
// 与 server 包的 testing.ts 同一思路；client-core 不依赖 server，这里各留一份最小实现。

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
          timers.delete(timer.id);
          now = Math.max(now, timer.at);
          timer.fn();
        }
      }
      now = target;
    },
  };
}

/** 测试用传输：记录发送与连接时刻，测试里手动触发事件 */
export class FakeTransport implements Transport {
  readonly sent: string[] = [];
  /** 每次 connect 时的时钟读数，用来核对重连间隔 */
  readonly connectTimes: number[] = [];
  handler: TransportHandler | undefined;
  readonly #clock: FakeClock;

  constructor(clock: FakeClock) {
    this.#clock = clock;
  }

  connect(handler: TransportHandler): void {
    this.connectTimes.push(this.#clock.now());
    this.handler = handler;
  }

  send(text: string): void {
    this.sent.push(text);
  }

  close(): void {}

  fireOpen(): void {
    this.handler?.onOpen();
  }

  fireText(text: string): void {
    this.handler?.onText(text);
  }

  fireClose(): void {
    this.handler?.onClose();
  }

  fireError(error: unknown): void {
    this.handler?.onError(error);
  }
}
