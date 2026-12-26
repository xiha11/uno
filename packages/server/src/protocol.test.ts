import { describe, expect, it } from "vitest";
import { createFakeClock, createTestServer } from "./testing.js";

describe("协议通路", () => {
  it("连接成功", () => {
    const test = createTestServer();
    const client = test.connect();
    expect(client.isOpen).toBe(true);
    test.close();
  });

  it("心跳保活：收到心跳后回应，连接保持", () => {
    const clock = createFakeClock();
    const test = createTestServer({ clock });
    const client = test.connect();
    client.send({ type: "heartbeat" });
    expect(client.receive()).toEqual([{ type: "heartbeat_ack" }]);
    clock.advance(20_000);
    client.send({ type: "heartbeat" });
    clock.advance(20_000);
    expect(client.isOpen).toBe(true);
    test.close();
  });

  it("超过心跳超时没收到任何消息，服务器断开连接", () => {
    const clock = createFakeClock();
    const test = createTestServer({ clock });
    const client = test.connect();
    clock.advance(29_999);
    expect(client.isOpen).toBe(true);
    clock.advance(1);
    expect(client.isOpen).toBe(false);
    expect(client.closedByServer).toBe(true);
    test.close();
  });

  it("收到消息会刷新心跳超时", () => {
    const clock = createFakeClock();
    const test = createTestServer({ clock });
    const client = test.connect();
    clock.advance(20_000);
    client.send({ type: "heartbeat" });
    clock.advance(29_999);
    expect(client.isOpen).toBe(true);
    clock.advance(1);
    expect(client.isOpen).toBe(false);
    expect(client.closedByServer).toBe(true);
    test.close();
  });

  it("心跳超时和限速参数可注入", () => {
    const clock = createFakeClock();
    const test = createTestServer({
      clock,
      heartbeatTimeoutMs: 100,
      rateLimit: { capacity: 2, refillPerSecond: 1 },
    });
    const client = test.connect();
    clock.advance(99);
    expect(client.isOpen).toBe(true);
    clock.advance(1);
    expect(client.isOpen).toBe(false);
    test.close();
  });
});

describe("非法消息", () => {
  it.each([
    "not json",
    '{"type":"nope"}',
    "42",
    '["heartbeat"]',
    '{"type":"error","code":"x"}',
    // type 是原型成员名：查解析表不能走到 Object.prototype 上
    '{"type":"__proto__"}',
    '{"type":"constructor"}',
    '{"type":"toString"}',
    '{"type":"valueOf"}',
    '{"type":"hasOwnProperty"}',
  ])("非法或未知消息 %s 被拒绝并回错误，服务器不崩溃", (text) => {
    const test = createTestServer();
    const client = test.connect();
    client.sendRaw(text);
    expect(client.receive()).toEqual([
      {
        type: "error",
        code: "invalid_message",
        message: expect.any(String),
      },
    ]);
    // 之后心跳仍然正常：服务器没有崩溃
    client.send({ type: "heartbeat" });
    expect(client.receive()).toEqual([{ type: "heartbeat_ack" }]);
    test.close();
  });
});

describe("限速", () => {
  it("超过令牌桶容量的消息被丢弃并回限速错误，限速错误最多每秒一条", () => {
    const clock = createFakeClock();
    const test = createTestServer({ clock });
    const client = test.connect();

    // 默认容量 20：前 20 条全部收到回应
    for (let i = 0; i < 20; i += 1) {
      client.send({ type: "heartbeat" });
    }
    expect(client.receive()).toHaveLength(20);

    // 第 21 条被丢弃，回一条限速错误
    client.send({ type: "heartbeat" });
    expect(client.receive()).toEqual([
      { type: "error", code: "rate_limited", message: expect.any(String) },
    ]);

    // 同一秒内再发：仍然丢弃，但不重发限速错误
    client.send({ type: "heartbeat" });
    expect(client.receive()).toEqual([]);

    // 推进 0.5 秒补 5 个令牌：5 条通过，第 6 条丢弃且不足 1 秒，无新错误
    clock.advance(500);
    for (let i = 0; i < 5; i += 1) {
      client.send({ type: "heartbeat" });
    }
    expect(client.receive()).toHaveLength(5);
    client.send({ type: "heartbeat" });
    expect(client.receive()).toEqual([]);

    // 再推进 0.5 秒，距上次限速错误满 1 秒：超出的那条回新的限速错误
    clock.advance(500);
    for (let i = 0; i < 5; i += 1) {
      client.send({ type: "heartbeat" });
    }
    expect(client.receive()).toHaveLength(5);
    client.send({ type: "heartbeat" });
    expect(client.receive()).toEqual([
      { type: "error", code: "rate_limited", message: expect.any(String) },
    ]);
    test.close();
  });
});
