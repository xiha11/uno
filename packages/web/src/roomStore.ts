import type { ErrorMessage, RoomSnapshot } from "@uno/client-core";
import { create } from "zustand";

// 房间与错误的界面状态：由 unoClient.ts 把 client-core 的 roomClient 桥接进来。
// 错误提示在离开页面或重新提交时清掉（见 App.tsx 与各页面）。

interface RoomStoreState {
  /** 当前房间快照；不在任何房间里时是 undefined */
  room: RoomSnapshot | undefined;
  /** 最近一次被拒绝的错误；展示后由界面清除 */
  error: ErrorMessage | undefined;
  setRoom: (room: RoomSnapshot | undefined) => void;
  setError: (error: ErrorMessage) => void;
  clearError: () => void;
}

export const useRoomStore = create<RoomStoreState>((set) => ({
  room: undefined,
  error: undefined,
  setRoom: (room) => set({ room }),
  setError: (error) => set({ error }),
  clearError: () => set({ error: undefined }),
}));
