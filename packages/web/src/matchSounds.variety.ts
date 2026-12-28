import { soundById } from "./soundCatalog";
import type { PendingSound } from "./pendingSound";

// 丰富度（规格 #33 丰富度一节，#39）：每条待播随机选变体、微调音高
// （±4%）与音量（±1.5dB），同一份随机序列输出确定。事件规则（经
// matchSounds.eventSounds.ts 的 emit）与试听页（SoundsPage）共用这一个
// 入口；我的/对手的基准音量在 pendingSound.ts（视角基准），两批最小间隔
// 与同时发声上限是跨调度的状态、在 soundPlayer.ts，都不在这。

/** 音高抖动幅度：规格的 ±4% 频率比换算成半音数 12·log2(1.04) ≈ 0.679 */
export const PITCH_JITTER_SEMITONES = 0.679;
/** 音量抖动幅度（dB，规格 ±1.5dB） */
export const VOLUME_JITTER_DB = 1.5;

/**
 * 给一条基准待播项加上丰富度（#39）：随机选变体下标、随机微调音高（±4%）
 * 与音量（±1.5dB）。每条待播固定消耗 3 次随机数（变体、音高、音量），
 * 同一段随机序列输出确定。事件规则与试听页共用。
 */
export function applyRichness(
  sound: PendingSound,
  random: () => number,
): PendingSound {
  const entry = soundById(sound.id);
  const variantIndex = Math.floor(random() * entry.variants.length);
  const pitchJitter = (random() * 2 - 1) * PITCH_JITTER_SEMITONES;
  const volumeJitter = (random() * 2 - 1) * VOLUME_JITTER_DB;
  return {
    ...sound,
    variantIndex,
    pitchSemitones: sound.pitchSemitones + pitchJitter,
    volumeDb: sound.volumeDb + volumeJitter,
  };
}
