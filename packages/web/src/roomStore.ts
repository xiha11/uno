import type { ErrorMessage, RoomSnapshot } from "@uno/client-core";
import { create } from "zustand";

// 房间、错误与被移出的界面状态：由 unoClient.ts 把 client-core 的 roomClient 桥接进来。
// 错误提示在离开页面或重新提交时清掉（见 App.tsx 与各页面）；
// 被移出的提示留在首页，同样在离开首页或重新提交时清掉。

interface RoomStoreState {
  /** 当前房间快照；不在任何房间里时是 undefined */
  room: RoomSnapshot | undefined;
  /** 最近一次被拒绝的错误；展示后由界面清除 */
  error: ErrorMessage | undefined;
  /** 刚被房主移出房间；首页据此显示提示并停留在首页 */
  kicked: boolean;
  setRoom: (room: RoomSnapshot | undefined) => void;
  setError: (error: ErrorMessage) => void;
  clearError: () => void;
  setKicked: (kicked: boolean) => void;
}

export const useRoomStore = create<RoomStoreState>((set) => ({
  room: undefined,
  error: undefined,
  kicked: false,
  setRoom: (room) => set({ room }),
  setError: (error) => set({ error }),
  clearError: () => set({ error: undefined }),
  setKicked: (kicked) => set({ kicked }),
}));
