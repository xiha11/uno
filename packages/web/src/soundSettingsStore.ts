import { create } from "zustand";
import {
  readStoredMusicEnabled,
  readStoredSfxEnabled,
  storeMusicEnabled,
  storeSfxEnabled,
} from "./soundSettingsStorage";
import { setSfxEnabled } from "./soundPlayer";

// 背景音乐与音效两个开关的界面状态（#45，照 profileStore 的写法）：初值从
// localStorage 读（soundSettingsStorage），切换时写回——刷新和换对局都保留，
// 两个开关都默认开启。音乐开关在本票只保存状态和显示（背景音乐 #46 接）；
// 音效开关同步给播放器（停音、门闸、打开时的确认音）。

interface SoundSettingsState {
  musicEnabled: boolean;
  sfxEnabled: boolean;
  setMusicEnabled: (value: boolean) => void;
  setSfxEnabled: (value: boolean) => void;
}

export const useSoundSettingsStore = create<SoundSettingsState>((set) => {
  const sfxEnabled = readStoredSfxEnabled(localStorage);
  if (!sfxEnabled) {
    // localStorage 里音效是关闭的：播放器模块默认开着，模块加载到这里把
    // 门闸对齐成关（此后 hook 每次也传 sfxEnabled 给纯函数，双保险）
    setSfxEnabled(false);
  }
  return {
    musicEnabled: readStoredMusicEnabled(localStorage),
    sfxEnabled,
    setMusicEnabled: (value) => {
      storeMusicEnabled(localStorage, value);
      set({ musicEnabled: value });
    },
    setSfxEnabled: (value) => {
      storeSfxEnabled(localStorage, value);
      // 播放器：关——立刻停掉在播音效；开——播一声确认（复用按钮按下音）
      setSfxEnabled(value);
      set({ sfxEnabled: value });
    },
  };
});
