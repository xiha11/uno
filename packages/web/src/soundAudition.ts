import type { PendingSound } from "./pendingSound";
import type { SoundEntry } from "./soundCatalog";

// 试听路由（issue #38）的待播项构造：试听 = 把这条音效按对局里的原样播一声，
// 延迟、音高、声像、音量全零，压低标记取自音效表（与 matchSounds 的待播项
// 一致）。播放通路不走这里——页面拿到结果后交给 soundPlayer.playSounds。

/** 试听一条音效的待播项：立即播、各项偏移全零、变体取第一个、视角按「我的」，
 * 压低标记与音效表一致（#39 的变体、抖动与视角由试听页按条件覆盖） */
export function auditionSound(entry: SoundEntry): PendingSound {
  return {
    id: entry.id,
    delayMs: 0,
    variantIndex: 0,
    pitchSemitones: 0,
    pan: 0,
    volumeDb: 0,
    fromMe: true,
    duckMusic: entry.duckMusic,
  };
}
