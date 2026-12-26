import type { ConnectionStatus } from "@uno/client-core";
import { create } from "zustand";

// 连接状态放 zustand store，界面订阅渲染。

interface ConnectionStoreState {
  status: ConnectionStatus;
  setStatus: (status: ConnectionStatus) => void;
}

export const useConnectionStore = create<ConnectionStoreState>((set) => ({
  status: "disconnected",
  setStatus: (status) => set({ status }),
}));
