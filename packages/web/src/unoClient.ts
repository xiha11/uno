import { createRoomClient, createUnoClient } from "@uno/client-core";
import { useConnectionStore } from "./connectionStore";
import { createSessionCredentialStorage } from "./credentialStorage";
import { settlesPendingSubmit } from "./pendingSubmit";
import { useRoomStore } from "./roomStore";
import { createWebSocketTransport } from "./webSocketTransport";
import { resolveWebSocketUrl } from "./wsUrl";

// 页面级的无界面核心实例：传输地址与页面同源，凭据只保存在当前标签页。
// 房间状态、错误、被移出、房间过期与提交在途在这里桥接进 zustand，界面只订阅 store。

export const credentialStorage = createSessionCredentialStorage(sessionStorage);

export const unoClient = createUnoClient({
  transport: createWebSocketTransport(resolveWebSocketUrl(window.location)),
});

export const roomClient = createRoomClient({
  client: unoClient,
  credentialStorage,
});

unoClient.onStatusChange((status) => {
  useConnectionStore.getState().setStatus(status);
  // 连接断开时提交不会再有结果，解除在途让按钮恢复可用（判定见 pendingSubmit.ts）
  if (settlesPendingSubmit({ kind: "connection_status", status })) {
    useRoomStore.getState().setPendingSubmit(false);
  }
});

roomClient.onRoomChange((room) => {
  const state = useRoomStore.getState();
  state.setRoom(room);
  // 收到新的房间快照即提交有了结果，解除在途
  if (room !== undefined && settlesPendingSubmit({ kind: "room_snapshot" })) {
    state.setPendingSubmit(false);
  }
});

roomClient.onError((error) => {
  const state = useRoomStore.getState();
  state.setError(error);
  // 被拒绝也算有结果，解除在途让玩家能立刻重试
  if (settlesPendingSubmit({ kind: "error" })) {
    state.setPendingSubmit(false);
  }
});

roomClient.onKicked(() => {
  useRoomStore.getState().setKicked(true);
});

roomClient.onRoomExpired(() => {
  useRoomStore.getState().setRoomExpired(true);
});

roomClient.onRoomLost(() => {
  useRoomStore.getState().setRoomLost(true);
});
