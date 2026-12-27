import { describe, expect, it } from "vitest";
import type { ErrorMessage, ServerMessage } from "@uno/shared";
import { createUnoClient, type ConnectionStatus } from "./client.js";
import { createFakeClock, FakeTransport } from "./testing.js";

// 抖动随机数固定取 1：实际间隔等于未抖动的基准值（0.5 秒起步、逐次翻倍、5 秒封顶），
// 让退避序列可以逐毫秒断言。
function setupClient() {
  const clock = createFakeClock();
  const transport = new FakeTransport(clock);
  const client = createUnoClient({
    transport,
    clock,
    backoff: { random: () => 1 },
  });
  return { clock, transport, client };
}

describe("连接状态", () => {
  it("启动后进入连接中，连接成功后为已连接", () => {
    const { transport, client } = setupClient();
    expect(client.getStatus()).toBe("disconnected");
    client.start();
    expect(client.getStatus()).toBe("connecting");
    transport.fireOpen();
    expect(client.getStatus()).toBe("connected");
  });

  it("状态订阅按顺序收到每一次变化，可取消订阅", () => {
    const { transport, client } = setupClient();
    const statuses: ConnectionStatus[] = [];
    const unsubscribe = client.onStatusChange((next) => statuses.push(next));
    client.start();
    transport.fireOpen();
    transport.fireClose();
    transport.fireOpen();
    unsubscribe();
    transport.fireClose();
    expect(statuses).toEqual([
      "connecting",
      "connected",
      "reconnecting",
      "connected",
    ]);
    expect(client.getStatus()).toBe("reconnecting");
  });

  it("启动前和已连接时重复启动都只建立一条连接", () => {
    const { transport, client } = setupClient();
    client.start();
    client.start();
    expect(transport.connectTimes).toHaveLength(1);
    transport.fireOpen();
    client.start();
    expect(transport.connectTimes).toHaveLength(1);
  });

  it("主动关闭后回到未连接，等待重连时关闭则不再发起连接", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    transport.fireClose();
    expect(client.getStatus()).toBe("reconnecting");
    client.close();
    expect(client.getStatus()).toBe("disconnected");
    clock.advance(120_000);
    expect(transport.connectTimes).toHaveLength(1);
    client.close();
    expect(client.getStatus()).toBe("disconnected");
  });

  it("关闭后可以再次启动", () => {
    const { transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    client.close();
    client.start();
    expect(client.getStatus()).toBe("connecting");
    expect(transport.connectTimes).toHaveLength(2);
    transport.fireOpen();
    expect(client.getStatus()).toBe("connected");
  });
});

describe("自动重连", () => {
  it("连接被关闭后进入重连中，按退避间隔重连，成功后回到已连接", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    transport.fireClose();
    expect(client.getStatus()).toBe("reconnecting");
    clock.advance(499);
    expect(transport.connectTimes).toHaveLength(1);
    clock.advance(1);
    expect(transport.connectTimes).toHaveLength(2);
    transport.fireOpen();
    expect(client.getStatus()).toBe("connected");
  });

  it("重连间隔逐次翻倍且不超过 5 秒上限", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    const gaps: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const closedAt = clock.now();
      transport.fireClose();
      clock.advance(60_000);
      gaps.push((transport.connectTimes.at(-1) as number) - closedAt);
    }
    expect(gaps).toEqual([
      500, 1_000, 2_000, 4_000, 5_000, 5_000, 5_000, 5_000,
    ]);
  });

  it("重连成功后计数清零，下次断开从 0.5 秒重新退避", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    for (let i = 0; i < 3; i += 1) {
      transport.fireClose();
      clock.advance(60_000);
    }
    const before = transport.connectTimes.length;
    transport.fireOpen();
    transport.fireClose();
    clock.advance(499);
    expect(transport.connectTimes).toHaveLength(before);
    clock.advance(1);
    expect(transport.connectTimes).toHaveLength(before + 1);
  });

  it("重连成功通知 onReconnected 订阅者，首次连接成功不通知", () => {
    const { transport, client } = setupClient();
    const reconnections: Array<undefined> = [];
    client.onReconnected(() => reconnections.push(undefined));
    client.start();
    transport.fireOpen();
    expect(reconnections).toHaveLength(0);
    transport.fireClose();
    transport.fireOpen();
    expect(client.getStatus()).toBe("connected");
    expect(reconnections).toHaveLength(1);
  });
});

describe("立刻重连", () => {
  it("等待重连期间调用：跳过剩余等待马上发起连接，连上后照常通知重连成功", () => {
    const { clock, transport, client } = setupClient();
    const reconnections: Array<undefined> = [];
    client.onReconnected(() => reconnections.push(undefined));
    client.start();
    transport.fireOpen();
    transport.fireClose();
    expect(client.getStatus()).toBe("reconnecting");
    // 首次重连间隔 0.5 秒，还没到期就调用
    clock.advance(100);
    expect(transport.connectTimes).toHaveLength(1);
    client.reconnectNow();
    expect(transport.connectTimes).toHaveLength(2);
    expect(client.getStatus()).toBe("reconnecting");
    // 等待中的定时器已取消：到点不再多发一次连接
    clock.advance(60_000);
    expect(transport.connectTimes).toHaveLength(2);
    transport.fireOpen();
    expect(client.getStatus()).toBe("connected");
    expect(reconnections).toHaveLength(1);
  });

  it("已连接时调用不做任何事", () => {
    const { transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    client.reconnectNow();
    expect(transport.connectTimes).toHaveLength(1);
    expect(client.getStatus()).toBe("connected");
  });

  it("重连间隔已到期、连接已在途时调用不做任何事（不重复连接）", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    transport.fireClose();
    clock.advance(500);
    expect(transport.connectTimes).toHaveLength(2);
    client.reconnectNow();
    expect(transport.connectTimes).toHaveLength(2);
  });

  it("未连接（还没启动）时调用不做任何事", () => {
    const { transport, client } = setupClient();
    client.reconnectNow();
    expect(transport.connectTimes).toHaveLength(0);
  });

  it("等待重连期间主动关闭后调用不再发起连接", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    transport.fireClose();
    client.close();
    clock.advance(100);
    client.reconnectNow();
    expect(transport.connectTimes).toHaveLength(1);
    expect(client.getStatus()).toBe("disconnected");
  });
});

describe("心跳", () => {
  it("已连接时每隔 10 秒发出一条心跳", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    expect(transport.sent).toEqual([]);
    clock.advance(9_999);
    expect(transport.sent).toEqual([]);
    clock.advance(1);
    expect(transport.sent).toEqual(['{"type":"heartbeat"}']);
    clock.advance(10_000);
    expect(transport.sent).toEqual([
      '{"type":"heartbeat"}',
      '{"type":"heartbeat"}',
    ]);
  });

  it("断开后不再发心跳，重连成功后恢复", () => {
    const { clock, transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    transport.fireClose();
    clock.advance(60_000);
    expect(transport.sent).toEqual([]);
    transport.fireOpen();
    clock.advance(10_000);
    expect(transport.sent).toEqual(['{"type":"heartbeat"}']);
  });

  it("心跳间隔可注入", () => {
    const clock = createFakeClock();
    const transport = new FakeTransport(clock);
    const client = createUnoClient({
      transport,
      clock,
      heartbeatIntervalMs: 2_000,
    });
    client.start();
    transport.fireOpen();
    clock.advance(2_000);
    expect(transport.sent).toEqual(['{"type":"heartbeat"}']);
  });
});

describe("消息收发", () => {
  it("发送客户端消息走协议编码", () => {
    const { transport, client } = setupClient();
    client.start();
    transport.fireOpen();
    client.send({ type: "heartbeat" });
    expect(transport.sent).toEqual(['{"type":"heartbeat"}']);
  });

  it("未连接时发送被丢弃", () => {
    const { transport, client } = setupClient();
    client.send({ type: "heartbeat" });
    client.start();
    client.send({ type: "heartbeat" });
    transport.fireClose();
    client.send({ type: "heartbeat" });
    expect(transport.sent).toEqual([]);
  });

  it("收到的服务器消息解码后交给订阅者，解码失败的消息忽略", () => {
    const { transport, client } = setupClient();
    const received: ServerMessage[] = [];
    client.onMessage((message) => received.push(message));
    client.start();
    transport.fireText('{"type":"heartbeat_ack"}');
    transport.fireText("不是 JSON");
    transport.fireText('{"type":"unknown_kind"}');
    expect(received).toEqual([{ type: "heartbeat_ack" }]);
  });

  it("按 type 注册的处理器优先，其余消息仍进通用订阅", () => {
    const { transport, client } = setupClient();
    const generic: ServerMessage[] = [];
    const errors: ErrorMessage[] = [];
    client.onMessage((message) => generic.push(message));
    client.onMessageType("error", (message) => errors.push(message));
    client.start();
    transport.fireText(
      '{"type":"error","code":"rate_limited","message":"发送过快，该消息已被丢弃"}',
    );
    transport.fireText('{"type":"heartbeat_ack"}');
    expect(errors).toEqual([
      {
        type: "error",
        code: "rate_limited",
        message: "发送过快，该消息已被丢弃",
      },
    ]);
    expect(generic).toEqual([{ type: "heartbeat_ack" }]);
  });

  it("订阅返回取消函数，取消后不再收到", () => {
    const { transport, client } = setupClient();
    const received: ServerMessage[] = [];
    const unsubscribe = client.onMessage((message) => received.push(message));
    client.start();
    transport.fireText('{"type":"heartbeat_ack"}');
    unsubscribe();
    transport.fireText('{"type":"heartbeat_ack"}');
    expect(received).toEqual([{ type: "heartbeat_ack" }]);
  });
});
