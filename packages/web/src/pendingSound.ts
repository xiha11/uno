import { soundById, type SoundId } from "./soundCatalog";

// 待播项（对局音效输出的「一条」）的中立模块：类型与基准构造都在这里，
// 规则层（matchSounds.ts）、播放器（soundPlayer.ts）与试听（soundAudition.ts）
// 共用——谁也不用从规则模块取类型。构造是纯函数：延迟、声像、视角、音高、
// 音量由调用方给定，压低标记取自音效表，变体下标先置 0（随机选变体与
// 音高 / 音量抖动由 matchSounds 的 applyRichness 统一施加）。

/** 一条待播音效（输出项） */
export interface PendingSound {
  /** 音效标识（音效表 soundCatalog.ts 的条目） */
  id: SoundId;
  /** 距调用时刻的延迟（毫秒） */
  delayMs: number;
  /** 变体下标（音效表 variants 数组内；#39 起随机选） */
  variantIndex: number;
  /** 音高偏移（半音数，0 为不变；#39 起随机抖动 ±4%） */
  pitchSemitones: number;
  /** 声像：−1 左 … 0 居中 … +1 右（#39 起按座位边产生） */
  pan: number;
  /**
   * 声像扫动的起点与终点（#41 清单 15 手牌轮换）：给出时，播放器在整条
   * 音效的时长内把立体声声像从 panSweep.from 线性扫到 panSweep.to（
   * StereoPannerNode.pan 的线性斜坡），pan 字段不再参与（留给不支持扫动
   * 的场合作静态回退值）；缺省时声像恒为 pan 不扫动。复合音里只有层上
   * 标记 sweeps 的层跟随扫动（规格只说「呼」沿出牌方向扫，见 soundCatalog
   * 的 SoundLayer），其余层停在静态 pan。起点与终点成对出现在同一个对象
   * 里，不存在只给其一的状态。
   */
  panSweep?: { from: number; to: number };
  /** 音量偏移（dB；#39 起含视角基准与随机抖动 ±1.5dB） */
  volumeDb: number;
  /** 出牌者是不是我（播放器据此决定要不要低通；开局发牌按「我」处理） */
  fromMe: boolean;
  /** 响起时是否压低背景音乐（#46 消费） */
  duckMusic: boolean;
}

/** 我的基准音量（比中性响一点；对手 −1.5，两者相差 3dB） */
export const ME_VOLUME_DB = 1.5;
/** 对手基准音量（比中性轻一点；闷不闷由播放器按视角低通，不在这） */
export const OPPONENT_VOLUME_DB = -1.5;

/** 基准待播项的入参：volumeDb 缺省按视角基准（我 +1.5、对手 −1.5） */
export interface PendingSoundSpec {
  /** 音效标识 */
  id: SoundId;
  /** 距调用时刻的延迟（毫秒） */
  delayMs: number;
  /** 出牌者是不是我 */
  fromMe: boolean;
  /** 声像（−1 左 … 0 居中 … +1 右） */
  pan: number;
  /** 规则自己定的音高偏移（叠加升半音等；缺省 0） */
  pitchSemitones?: number;
  /** 音量偏移（dB；缺省按视角基准） */
  volumeDb?: number;
  /** 扫声像（成对给出起点与终点；缺省不扫） */
  sweep?: { from: number; to: number };
}

/**
 * 一条基准待播项：延迟、声像、视角由规则给定；规则自己定的音高偏移（#40 的
 * 叠加升半音）从 pitchSemitones 进，applyRichness 在它之上再叠 ±4% 抖动；
 * 扫声像（#41 清单 15）由 sweep 成对给出（panSweep，播放器按条目时长
 * 排线性斜坡）；变体、音量抖动交给 applyRichness。
 */
export function pendingSound(spec: PendingSoundSpec): PendingSound {
  const entry = soundById(spec.id);
  return {
    id: spec.id,
    delayMs: spec.delayMs,
    variantIndex: 0,
    pitchSemitones: spec.pitchSemitones ?? 0,
    pan: spec.pan,
    panSweep: spec.sweep,
    volumeDb:
      spec.volumeDb ?? (spec.fromMe ? ME_VOLUME_DB : OPPONENT_VOLUME_DB),
    fromMe: spec.fromMe,
    duckMusic: entry.duckMusic,
  };
}

/** 这一批事件音里最晚结束的时刻（延迟 + 时长的最大值）：提醒音的排程基准 */
export function eventBatchEndMs(
  eventSounds: ReadonlyArray<PendingSound>,
): number {
  return eventSounds.reduce(
    (latest, sound) =>
      Math.max(latest, sound.delayMs + soundById(sound.id).durationMs),
    0,
  );
}
