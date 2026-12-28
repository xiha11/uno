import { create } from "zustand";
import {
  readStoredMusicEnabled,
  readStoredSoundEffectEnabled,
  storeMusicEnabled,
  storeSoundEffectEnabled,
} from "./soundSettingsStorage";
import { setSoundEffectEnabled } from "./soundPlayer";

// 背景音乐与音效两个开关的界面状态（#45，照 profileStore 的写法）：初值从
// localStorage 读（soundSettingsStorage），切换时写回——刷新和换对局都保留，
// 两个开关都默认开启。音乐开关由 useMusic 订阅并交给音乐播放器（musicPlayer
// 重算目标：关则淡出、开则淡入）；音效开关同步给播放器（停音、门闸、打开
// 时的确认音）。

interface SoundSettingsState {
  musicEnabled: boolean;
  soundEffectEnabled: boolean;
  setMusicEnabled: (value: boolean) => void;
  setSoundEffectEnabled: (value: boolean) => void;
}

export const useSoundSettingsStore = create<SoundSettingsState>((set) => {
  const soundEffectEnabled = readStoredSoundEffectEnabled(localStorage);
  if (!soundEffectEnabled) {
    // localStorage 里音效是关闭的：播放器模块默认开着，模块加载到这里把
    // 门闸对齐成关（此后 hook 每次也传 soundEffectEnabled 给纯函数，双保险）
    setSoundEffectEnabled(false);
  }
  return {
    musicEnabled: readStoredMusicEnabled(localStorage),
    soundEffectEnabled,
    setMusicEnabled: (value) => {
      storeMusicEnabled(localStorage, value);
      set({ musicEnabled: value });
    },
    setSoundEffectEnabled: (value) => {
      storeSoundEffectEnabled(localStorage, value);
      // 播放器：关——立刻停掉在播音效；开——播一声确认（复用按钮按下音）
      setSoundEffectEnabled(value);
      set({ soundEffectEnabled: value });
    },
  };
});
