import type { ConnectionStatus } from "@uno/client-core";

// 建房、加入提交在途的解除判定（纯函数）：提交后按钮禁用，直到有结果——
// 收到新的房间快照或错误；连接断开也算有结果（消息已按未连接丢弃的语义，不会再有回复）。
// 仍是「已连接」的状态变化不解除，在途继续等待。事件源在 unoClient.ts 桥接处。

export type SubmitOutcome =
  | { kind: "room_snapshot" }
  | { kind: "error" }
  | { kind: "connection_status"; status: ConnectionStatus };

/** 这次事件是否解除「提交在途」：解除后按钮恢复可用 */
export function settlesPendingSubmit(outcome: SubmitOutcome): boolean {
  if (outcome.kind === "connection_status") {
    return outcome.status !== "connected";
  }
  return true;
}
