import { pendingSound, type PendingSound } from "./pendingSound";
import type { SoundEntry } from "./soundCatalog";

// 试听路由（issue #38）的待播项构造：试听 = 把这条音效按对局里的原样播
// 一声——延迟 0、居中、按「我」的视角基准构造（pendingSound，与对局里的
// 待播项同一个构造函数），压低标记取自音效表。播放通路不走这里——页面
// 拿到结果后交给 soundPlayer.playSounds。

/** 试听一条音效的待播项：立即播、各项偏移全零、变体取第一个、视角按「我的」
 *  （#39 的变体、抖动与视角由试听页按条件覆盖） */
export function auditionSound(entry: SoundEntry): PendingSound {
  return pendingSound({ id: entry.id, delayMs: 0, fromMe: true, pan: 0 });
}
