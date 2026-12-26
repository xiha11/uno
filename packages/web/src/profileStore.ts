import { create } from "zustand";
import { randomNickname } from "./nickname";

// 昵称跨页面沿用：首页填的昵称，进入加入页后保留，两处输入框共享同一份。

interface ProfileStoreState {
  nickname: string;
  setNickname: (nickname: string) => void;
}

export const useProfileStore = create<ProfileStoreState>((set) => ({
  nickname: randomNickname(),
  setNickname: (nickname) => set({ nickname }),
}));
