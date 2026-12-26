import { createRoomClient, createUnoClient } from "@uno/client-core";
import { useConnectionStore } from "./connectionStore";
import { createSessionCredentialStorage } from "./credentialStorage";
import { useRoomStore } from "./roomStore";
import { createWebSocketTransport } from "./webSocketTransport";
import { resolveWebSocketUrl } from "./wsUrl";

// 页面级的无界面核心实例：传输地址与页面同源，凭据只保存在当前标签页。
// 房间状态与错误在这里桥接进 zustand，界面只订阅 store。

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
});

roomClient.onRoomChange((room) => {
  useRoomStore.getState().setRoom(room);
});

roomClient.onError((error) => {
  useRoomStore.getState().setError(error);
});

roomClient.onKicked(() => {
  useRoomStore.getState().setKicked(true);
});
