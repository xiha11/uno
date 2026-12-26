import type { Transport, TransportHandler } from "@uno/client-core";

// 平台传输的浏览器实现：一条 WebSocket 连接。
// 出错事件本身不改变连接状态，核心层以紧随其后的关闭事件为准。

export function createWebSocketTransport(url: string): Transport {
  let socket: WebSocket | undefined;

  return {
    connect(handler: TransportHandler) {
      socket = new WebSocket(url);
      socket.onopen = () => handler.onOpen();
      socket.onmessage = (event) => handler.onText(String(event.data));
      socket.onclose = () => handler.onClose();
      socket.onerror = (event) => handler.onError(event);
    },
    send(text) {
      socket?.send(text);
    },
    close() {
      socket?.close();
    },
  };
}
