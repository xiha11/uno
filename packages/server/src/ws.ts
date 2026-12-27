import type { Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { ERROR_CODES, encodeServerMessage } from "@uno/shared";
import {
  createProtocolServer,
  INVALID_MESSAGE_TEXT,
  type Connection,
  type ProtocolServerOptions,
} from "./connection.js";

// ws 与协议处理器之间的薄适配器：把真实连接转成 Connection 接口。
// 测试里的假客户端实现的是同一个接口（testing.ts）。

export const WEBSOCKET_PATH = "/ws";

/** 单条 WebSocket 消息的大小上限；合法消息不足 200 字节，16 KiB 已远超需要 */
export const MAX_MESSAGE_BYTES = 16 * 1024;

export function attachWebSocketServer(
  httpServer: HttpServer,
  options: ProtocolServerOptions = {},
): WebSocketServer {
  const wss = new WebSocketServer({
    server: httpServer,
    path: WEBSOCKET_PATH,
    maxPayload: MAX_MESSAGE_BYTES,
  });
  const protocolServer = createProtocolServer(options);

  wss.on("connection", (socket: WebSocket) => {
    const connection: Connection = {
      send: (text) => socket.send(text),
      close: () => socket.close(),
    };
    const handler = protocolServer.accept(connection);
    socket.on("message", (data) => {
      // 任何异常都按非法消息处理并关闭这条连接，绝不让异常冒出监听器
      // （异常冒出去就是未处理异常，整个进程跟着退出）。
      try {
        handler.onMessage(data.toString());
      } catch {
        try {
          socket.send(
            encodeServerMessage({
              type: "error",
              code: ERROR_CODES.INVALID_MESSAGE,
              message: INVALID_MESSAGE_TEXT,
            }),
          );
        } catch {
          // 回错误也失败时只关闭连接
        }
        socket.close();
      }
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
