import type { RoomLinkState } from "@uno/client-core";

// 连接状态提示的文案（纯函数）：大厅和对局页在非「已连接」时显示的那一行。
// 「已连接」不显示提示，其余状态各有一句。

/** 这次连接状态的提示文案；undefined 表示不显示 */
export function linkHint(state: RoomLinkState): string | undefined {
  switch (state) {
    case "connected":
      return undefined;
    case "recovering":
      return "正在回到座位…";
    // reconnecting 是断线正在重试；offline 是还没连上或连接已关，
    // 在房间页出现时同样按断线提示
    default:
      return "连接已断开，正在重连…";
  }
}
