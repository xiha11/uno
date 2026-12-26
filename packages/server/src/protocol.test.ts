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
});
