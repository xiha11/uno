import type { ConnectionStatus } from "@uno/client-core";

// 连接状态的中文标签（沿用 #4 前端的显示）。
export const STATUS_LABELS: Record<ConnectionStatus, string> = {
  disconnected: "未连接",
  connecting: "连接中",
  connected: "已连接",
  reconnecting: "重连中",
};
