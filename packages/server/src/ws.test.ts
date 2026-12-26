import { getRequestListener } from "@hono/node-server";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "./app.js";
import { attachWebSocketServer, MAX_MESSAGE_BYTES } from "./ws.js";

// 真实链路抽查：HTTP 与 WebSocket 同进程同端口。
// 只监听端口 0（系统分配空闲端口），不占固定端口。

let server: Server | undefined;
let port = 0;

afterEach(async () => {
  if (server === undefined) {
    return;
  }
  await new Promise<void>((resolve) => {
    server!.close(() => resolve());
  });
  server = undefined;
});

function startServer(): Promise<void> {
  return new Promise((resolve) => {
    const app = createApp();
    const httpServer = createServer(getRequestListener(app.fetch));
    attachWebSocketServer(httpServer);
    server = httpServer;
    httpServer.listen(0, () => {
      const address = httpServer.address();
      if (address !== null && typeof address !== "string") {
        port = address.port;
      }
      resolve();
    });
  });
}

function openSocket(path: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    socket.on("open", () => resolve(socket));
    socket.on("error", reject);
  });
}

function nextMessage(socket: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    socket.once("message", (data) => resolve(data.toString()));
    socket.once("error", reject);
  });
}

describe("WebSocket 端点", () => {
  it("/ws 握手成功并完成一次心跳往返", async () => {
    await startServer();
    const socket = await openSocket("/ws");
    socket.send('{"type":"heartbeat"}');
    expect(JSON.parse(await nextMessage(socket))).toEqual({
      type: "heartbeat_ack",
    });
    socket.close();
  });

  it("其他路径不做 WebSocket 握手", async () => {
    await startServer();
    await expect(openSocket("/nope")).rejects.toThrow(
      /Unexpected server response/,
    );
  });

  it("type 为原型成员名的畸形消息被拒绝，服务器进程仍在、连接可用", async () => {
    await startServer();
    const socket = await openSocket("/ws");
    for (const type of [
      "__proto__",
      "constructor",
      "toString",
      "valueOf",
      "hasOwnProperty",
    ]) {
      socket.send(JSON.stringify({ type }));
      expect(JSON.parse(await nextMessage(socket))).toMatchObject({
        type: "error",
        code: "invalid_message",
      });
    }
    // 服务器没有崩溃：同一条连接和新的连接都还能正常心跳
    socket.send('{"type":"heartbeat"}');
    expect(JSON.parse(await nextMessage(socket))).toEqual({
      type: "heartbeat_ack",
    });
    socket.close();
    const another = await openSocket("/ws");
    another.send('{"type":"heartbeat"}');
    expect(JSON.parse(await nextMessage(another))).toEqual({
      type: "heartbeat_ack",
    });
    another.close();
  });

  it("超过大小上限的连接被关闭（1009），之后服务器不受影响", async () => {
    await startServer();
    const socket = await openSocket("/ws");
    const closed = new Promise<number>((resolve, reject) => {
      socket.once("close", (code) => resolve(code));
      socket.once("error", reject);
    });
    // 合法消息不足 200 字节，这里超上限 1 字节
    socket.send("x".repeat(MAX_MESSAGE_BYTES + 1));
    expect(await closed).toBe(1009);

    // 服务器不受影响：新连接照常完成心跳往返
    const next = await openSocket("/ws");
    next.send('{"type":"heartbeat"}');
    expect(JSON.parse(await nextMessage(next))).toEqual({
      type: "heartbeat_ack",
    });
    next.close();
  });
});
