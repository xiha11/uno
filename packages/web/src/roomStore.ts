import type {
  ErrorMessage,
  MatchEvent,
  RoomSnapshot,
  RoomLinkState,
} from "@uno/client-core";
import { create } from "zustand";
import type { KickedReason } from "./kickMessage";
import type { SoloStep } from "./soloFlow";

// 房间、错误、被移出、提交在途、对局事件与房间链路连接状态的界面状态：
// 由 unoClient.ts 把 client-core 的 roomClient 桥接进来。错误提示在离开页面或
// 重新提交时清掉（见 App.tsx 与各页面）；被移出、房间过期的提示留在首页，
// 同样在离开首页或重新提交时清掉。

interface RoomStoreState {
  /** 当前房间快照；不在任何房间里时是 undefined */
  room: RoomSnapshot | undefined;
  /** 已收到的对局事件（累积、按发生顺序），传给牌桌的最近动作提示 */
  matchEvents: MatchEvent[];
  /** 回合剩余毫秒数（client-core 每秒更新）；null 表示不计时，界面不显示剩余时间 */
  turnRemainingMs: number | null;
  /** 房间链路的连接状态：已连接、断线重试中、已连上在等快照（回到座位中）、还没连上 */
  linkState: RoomLinkState;
  /** 最近一次被拒绝的错误；展示后由界面清除 */
  error: ErrorMessage | undefined;
  /** 被要求离开房间的原因（房主移出 / 座位被接管）；undefined 表示没有被要求离开 */
  kicked: KickedReason | undefined;
  /** 房间因长时间空闲被关闭（room_expired）；首页据此显示提示并停留在首页 */
  roomExpired: boolean;
  /** 凭据重连被拒（座位已不在房间）；首页据此显示提示并停留在首页 */
  roomLost: boolean;
  /** 建房、加入已提交但还没有结果；提交按钮据此禁用，防重复提交 */
  pendingSubmit: boolean;
  /** 「单机」流程进行到哪一步（建房 → 加 AI → 开始对局）；由 unoClient.ts 消费 */
  soloStep: SoloStep;
  setRoom: (room: RoomSnapshot | undefined) => void;
  setMatchEvents: (events: MatchEvent[]) => void;
  setTurnRemainingMs: (remainingMs: number | null) => void;
  setLinkState: (linkState: RoomLinkState) => void;
  setError: (error: ErrorMessage) => void;
  clearError: () => void;
  setKicked: (kicked: KickedReason | undefined) => void;
  setRoomExpired: (roomExpired: boolean) => void;
  setRoomLost: (roomLost: boolean) => void;
  setPendingSubmit: (pendingSubmit: boolean) => void;
  setSoloStep: (soloStep: SoloStep) => void;
}

export const useRoomStore = create<RoomStoreState>((set) => ({
  room: undefined,
  matchEvents: [],
  turnRemainingMs: null,
  linkState: "offline",
  error: undefined,
  kicked: undefined,
  roomExpired: false,
  roomLost: false,
  pendingSubmit: false,
  soloStep: "idle",
  setRoom: (room) => set({ room }),
  setMatchEvents: (matchEvents) => set({ matchEvents }),
  setTurnRemainingMs: (turnRemainingMs) => set({ turnRemainingMs }),
  setLinkState: (linkState) => set({ linkState }),
  setError: (error) => set({ error }),
  clearError: () => set({ error: undefined }),
  setKicked: (kicked) => set({ kicked }),
  setRoomExpired: (roomExpired) => set({ roomExpired }),
  setRoomLost: (roomLost) => set({ roomLost }),
  setPendingSubmit: (pendingSubmit) => set({ pendingSubmit }),
  setSoloStep: (soloStep) => set({ soloStep }),
}));
