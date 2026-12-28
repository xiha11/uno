import { useEffect } from "react";
import type { RoomPageView } from "./roomPageView";
import { updateMusic } from "./musicPlayer";
import { useSoundSettingsStore } from "./soundSettingsStore";

// 背景音乐 hook（issue #46）：挂在房间页、所有提前返回之前（与
// useMatchSounds 并排）。把页面形态（roomPageView 的三态；还没有房间时是
// undefined）与音乐开关交给播放器模块 updateMusic 重算目标——本 hook 不做
// 任何规则判断。音乐开关（#45）从开关 store 订阅：关则淡出、开则淡入。
// 下载由播放器在第一次拿到大厅 / 对局形态时触发，不阻塞首屏；上下文还没
// 解锁时拿不到输出口，等 soundPlayer 首次手势解锁的通知再开始下载。
// 卸载（离开房间页）时把页面形态清成 undefined——目标归 0、淡出后停源，
// 回到首页后音乐不再循环。清理只在卸载时执行：依赖数组为空的 effect 的
// 清理不会随 page / musicEnabled 变化跑，大厅 ↔ 对局的场景切换不受影响。

export function useMusic(page: RoomPageView | undefined): void {
  const musicEnabled = useSoundSettingsStore((state) => state.musicEnabled);
  useEffect(() => {
    updateMusic(page, musicEnabled);
  }, [page, musicEnabled]);
  useEffect(() => {
    return () => {
      updateMusic(undefined, true);
    };
  }, []);
}
