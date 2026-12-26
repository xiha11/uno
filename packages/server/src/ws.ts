import type { Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  createProtocolServer,
  type Connection,
  type ProtocolServerOptions,
} from "./connection.js";

// ws 与协议处理器之间的薄适配器：把真实连接转成 Connection 接口。
// 测试里的假客户端实现的是同一个接口（testing.ts）。

export const WEBSOCKET_PATH = "/ws";

export function attachWebSocketServer(
  httpServer: HttpServer,
  options: ProtocolServerOptions = {},
): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: WEBSOCKET_PATH });
  const protocolServer = createProtocolServer(options);

  wss.on("connection", (socket: WebSocket) => {
    const connection: Connection = {
      send: (text) => socket.send(text),
      close: () => socket.close(),
    };
    const handler = protocolServer.accept(connection);
    socket.on("message", (data) => {
      handler.onMessage(data.toString());
    });
    socket.on("close", () => {
      handler.onClose();
    });
    // 连接层出错时关掉连接，错误事件不落到未处理异常
    socket.on("error", () => {
      socket.close();
    });
  });

  return wss;
}
