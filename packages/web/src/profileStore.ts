import { create } from "zustand";
import { initialNickname } from "./nicknameStorage";

// 昵称跨页面沿用：首页填的昵称，进入加入页后保留，两处输入框共享同一份。
// 初始值（本次任务）：记住的本浏览器上一次成功建房或加入用的昵称，没有
// 记录时随机分配；成功进入房间后由 unoClient.ts 的桥接记住新的（判定见
// nicknameStorage）。存储不可用时静默退回随机昵称，不影响进入房间。

interface ProfileStoreState {
  nickname: string;
  setNickname: (nickname: string) => void;
}

export const useProfileStore = create<ProfileStoreState>((set) => ({
  nickname: initialNickname(localStorage),
  setNickname: (nickname) => set({ nickname }),
}));
