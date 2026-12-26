import { createRoomClient, createUnoClient } from "@uno/client-core";
import { useConnectionStore } from "./connectionStore";
import { serverWebSocketUrl } from "./config";
import {
  createSessionCredentialStorage,
  createSessionRoomStorage,
} from "./credentialStorage";
import { settlesPendingSubmit } from "./pendingSubmit";
import { useRoomStore } from "./roomStore";
import { createWebSocketTransport } from "./webSocketTransport";
import { resolveWebSocketUrl } from "./wsUrl";

// 页面级的无界面核心实例：传输地址默认与页面同源，配置了 VITE_SERVER_URL
// 时连配置的服务器（见 config.ts）；凭据与房间状态只保存在当前标签页。
// 房间状态、错误、被移出、房间过期、房间链路连接状态与提交在途在这里桥接进
// zustand，界面只订阅 store。

export const credentialStorage = createSessionCredentialStorage(sessionStorage);
export const roomStorage = createSessionRoomStorage(sessionStorage);

export const unoClient = createUnoClient({
  transport: createWebSocketTransport(
    serverWebSocketUrl ?? resolveWebSocketUrl(window.location),
  ),
});

export const roomClient = createRoomClient({
  client: unoClient,
  credentialStorage,
  roomStorage,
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
  if (room === undefined) {
    return;
  }
  // 「单机」：建房成功（第一份快照）后自动添加 1 个 AI；期间保持在途，
  // 等 AI 加上后的下一份快照再解除
  if (state.soloRequested) {
    state.setSoloRequested(false);
    roomClient.addAi();
    return;
  }
  // 收到新的房间快照即提交有了结果，解除在途
  if (settlesPendingSubmit({ kind: "room_snapshot" })) {
    state.setPendingSubmit(false);
  }
});

roomClient.onMatchEvents((events) => {
  useRoomStore.getState().setMatchEvents(events);
});

// 回合剩余时间的每秒更新由 client-core 的时钟驱动（快照带 serverTime/turnDeadline，
// 经时钟同步换算）；null 表示不计时，倒计时隐藏
roomClient.onTurnTick((remainingMs) => {
  useRoomStore.getState().setTurnRemainingMs(remainingMs);
});

roomClient.onError((error) => {
  const state = useRoomStore.getState();
  state.setError(error);
  // 被拒绝也算有结果，解除在途让玩家能立刻重试
  if (settlesPendingSubmit({ kind: "error" })) {
    state.setPendingSubmit(false);
  }
});

// 房间链路的连接状态（已连接 / 重连中 / 回到座位中 / 未连接）进 store，
// 大厅与对局页据此显示状态提示、禁用操作按钮
roomClient.onLinkStateChange((linkState) => {
  useRoomStore.getState().setLinkState(linkState);
});

roomClient.onKicked((reason) => {
  useRoomStore.getState().setKicked(reason);
});

roomClient.onRoomExpired(() => {
  useRoomStore.getState().setRoomExpired(true);
});

roomClient.onRoomLost(() => {
  useRoomStore.getState().setRoomLost(true);
});
