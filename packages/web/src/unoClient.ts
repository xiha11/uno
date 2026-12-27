import { createRoomClient, createUnoClient } from "@uno/client-core";
import type { MatchEvent } from "@uno/client-core";
import { useConnectionStore } from "./connectionStore";
import { serverWebSocketUrl } from "./config";
import {
  createSessionCredentialStorage,
  createSessionRoomStorage,
} from "./credentialStorage";
import { startsNewMatchSince } from "./matchAnimations";
import { nicknameToRemember, storeNickname } from "./nicknameStorage";
import { settlesPendingSubmit } from "./pendingSubmit";
import { roomPageView } from "./roomPageView";
import { useRoomStore } from "./roomStore";
import { advanceSoloFlow } from "./soloFlow";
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
    const state = useRoomStore.getState();
    // 「单机」流程一并停下（advanceSoloFlow 对断线的回答是回 idle、不发消息）
    const { step } = advanceSoloFlow(state.soloStep, {
      kind: "connection_status",
      status,
    });
    state.setSoloStep(step);
    state.setPendingSubmit(false);
  }
});

roomClient.onRoomChange((room) => {
  const state = useRoomStore.getState();
  state.setRoom(room);
  // 进入结算（前端修复五）：清掉对局中残留的被拒错误——错误提示已改为
  // 牌桌操作区显示、几秒自动消失，结算页不再重复显示上一局的旧错误
  if (room !== undefined && roomPageView(room) === "result") {
    state.clearError();
  }
  if (room === undefined) {
    return;
  }
  // 记住昵称（本次任务）：快照到达即建房/加入成功，记住「我」的座位上的
  // 昵称（服务器解析后实际使用的那个）——玩家当场改掉并以新昵称进入时
  // 记住新的。浏览器级持久存储在这里接（client-core 不接触浏览器全局）；
  // 存储不可用时静默退回，不影响进入房间（见 nicknameStorage）
  const rememberedNickname = nicknameToRemember(room);
  if (rememberedNickname !== undefined) {
    storeNickname(localStorage, rememberedNickname);
  }
  // 「单机」（规格第 19 行）：快照驱动下一步——建房成功加 1 个 AI、
  // AI 加上后开始对局，玩家直接进对局。每一步等上一步的快照再发下一条；
  // 流程未走完时保持在途，走完（回 idle）才解除
  const { step, action } = advanceSoloFlow(state.soloStep, {
    kind: "room_snapshot",
  });
  state.setSoloStep(step);
  if (action === "add_ai") {
    roomClient.addAi();
    return;
  }
  if (action === "start_match") {
    roomClient.startMatch();
    return;
  }
  // 收到新的房间快照即提交有了结果，解除在途
  if (settlesPendingSubmit({ kind: "room_snapshot" })) {
    state.setPendingSubmit(false);
  }
});

// 已处理完的事件列表（累积）：算「刚到的批次」用（前端修复六）。列表一直
// 带着本局开头的 match_started，判定必须只看刚到的批次，这里持有游标
let handledMatchEvents: ReadonlyArray<MatchEvent> | undefined;

roomClient.onMatchEvents((events) => {
  const state = useRoomStore.getState();
  state.setMatchEvents(events);
  // 开始新对局（再来一局后的第一批事件带开局事件，前端修复五）：清掉
  // 上一局残留的被拒错误。只看刚到的批次（前端修复六）——整份列表一直
  // 带着开局事件，按整份判断每来一批事件都会清一次，被拒提示活不过
  // 下一个人的行动
  if (startsNewMatchSince(handledMatchEvents, events)) {
    state.clearError();
  }
  handledMatchEvents = events;
});

// 回合剩余时间的每秒更新由 client-core 的时钟驱动（快照带 serverTime/turnDeadline，
// 经时钟同步换算）；null 表示不计时，剩余时间隐藏
roomClient.onTurnTick((remainingMs) => {
  useRoomStore.getState().setTurnRemainingMs(remainingMs);
});

roomClient.onError((error) => {
  const state = useRoomStore.getState();
  state.setError(error);
  // 「单机」流程被拒就停下（提示走这条错误通道，显示在当前页面），
  // 残留的步骤不能留给之后的快照去触发加 AI 或开局
  const { step } = advanceSoloFlow(state.soloStep, { kind: "error" });
  state.setSoloStep(step);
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

// 网络恢复（浏览器的 online 事件）时跳过重连等待、立刻重试：浏览器全局只在
// web 层接触（client-core 不感知平台），重连已在途或已连上时 reconnectNow
// 什么都不做（见 client-core）
window.addEventListener("online", () => {
  unoClient.reconnectNow();
});

roomClient.onKicked((reason) => {
  // 房间终结类通知同样终止「单机」流程：残留步骤不得留给之后的快照
  const state = useRoomStore.getState();
  state.setKicked(reason);
  state.setSoloStep("idle");
});

roomClient.onRoomExpired(() => {
  const state = useRoomStore.getState();
  state.setRoomExpired(true);
  state.setSoloStep("idle");
});

roomClient.onRoomLost(() => {
  const state = useRoomStore.getState();
  state.setRoomLost(true);
  state.setSoloStep("idle");
});
