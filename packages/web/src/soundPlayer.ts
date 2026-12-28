import { decodedAudio, soundEffectOutput } from "./audioContext";
import { applyRichness } from "./matchSounds.variety";
import { pendingSound, type PendingSound } from "./pendingSound";
import { soundById, type SoundId, type SoundLayer } from "./soundCatalog";

// 音效播放器：把规则层（matchSounds）输出的待播项排程到 audioContext 的
// 音效增益线上。本模块管「怎么响」——逐条按延迟排程、复合音按层叠加、按
// 视角低通（对手闷一点）、声像（静态值或整条时长内的线性扫动）、发声上限
// 与两批最小间隔、音效开关门闸、界面音入口与压低音乐的通知；「上下文、
// 三条增益线、解锁、下载解码」在 audioContext.ts，「什么时候产生哪些待播
// 项」在规则层 matchSounds，音乐的源与音量自动化在 musicPlayer.ts（带压低
// 标记的音效起播时经 onMusicDuck 通知它）。
//
// 播放：playSounds 接收「对局状态 → 待播音效列表」的输出，逐条按延迟排程；
// 该响的音还没解码完就直接跳过，不排队补播。任何音频异常（排程抛错、上下文
// 已关闭等）都在本模块内吞掉，不向调用方抛、不留未捕获的 rejection，绝不
// 影响对局。
//
// 页面不可见时不播新的音；切到后台把在播 / 已排程的全部停掉（含未触发的
// 压低通知；上下文的恢复在 audioContext、音乐的暂停在 musicPlayer）。
//
// 音效开关：setSoundEffectEnabled 关闭时立刻停掉全部在播 / 已排程的音效源、
// 门闸落下（playSounds、playUiSound 都不再出声）；打开时播一声确认（复用
// 按钮按下音）。开关的持久化与界面在 soundSettingsStore / SoundToggles。
//
// 两批最小间隔与同时发声上限：新一批的第一声不早于上一批第一声之后 120
// 毫秒（batchShiftMs 纯函数判定，界面音不受它约束）；在播 / 已排程的待播项
// 超过 8 条时停掉最旧一条的全部层（连同它尚未触发的压低通知）。这两条是
// 跨调度的状态，只放在本模块；纯函数 matchSounds 保持无状态。

/** 音效开关：关闭时立刻停掉在播的音效、之后不再播；初值开，真实状态由
 *  开关 store 在模块加载时用 setSoundEffectEnabled 对齐 */
let soundEffectEnabled = true;

/** 一条在播 / 已排程的音效：各层的源（一起起、一起停），连同它尚未触发的
 *  压低通知计时器——停这条音效时一起取消（停音、上限都按「一条」计） */
interface ActiveVoice {
  /** 这一待播项各层的源 */
  sources: AudioBufferSourceNode[];
  /** 尚未触发的压低通知（setTimeout 句柄）；undefined = 没有压低标记或已通知 */
  duckTimer?: number;
}

/** 已排程 / 正在播的音效，数组按加入序排（队头最旧） */
const activeVoices: ActiveVoice[] = [];

/** 对手出牌的低通截止频率：「闷一点」用低通实现，不为对手另存一套文件 */
const OPPONENT_LOWPASS_HZ = 2000;

/** 同时发声上限（条）：在播 / 已排程的待播项超过 8 条时停掉最旧那条的
 *  全部层（规格的「8 个声音」按一条音效计，不按层计——复合音的各层一起
 *  算一条，否则一批「出 +4 + 罚摸」就会把自己的拍落层挤掉） */
const MAX_CONCURRENT_VOICES = 8;

/** 相邻两批的最小间隔（毫秒）：新一批的第一声不早于上一批第一声之后 120
 *  毫秒（AI 连续快速行动时两批不同时起响） */
export const BATCH_MIN_GAP_MS = 120;

/**
 * 两批最小间隔的判定（纯函数）：距上一批第一声的预定起响不足 120 毫秒
 * 时，返回还要把这一批的第一声往后推多少毫秒；已经隔够了返回 0。时基由
 * 调用方定（播放器用 performance.now()），本函数只做减法。「上一批起响
 * 时刻」取上一批第一声被排定的绝对时刻（含它自己被推后的量）。
 */
export function batchShiftMs(lastBatchStartMs: number, nowMs: number): number {
  const earliest = lastBatchStartMs + BATCH_MIN_GAP_MS;
  return nowMs >= earliest ? 0 : earliest - nowMs;
}

/**
 * 整批平移（纯函数）：批内每条的延迟都加同一个平移量（批内相对延迟不变），
 * 再按有效起播时刻（delayMs）升序排序返回新数组、不修改入参。平移的是整批
 * 而不是第一条——第一条被推后时，提醒音等后面的条目要一起往后挪，不然
 * 提醒会在发牌声之前响、胜负的 300 毫秒也被压缩。
 */
export function shiftBatch(
  sounds: ReadonlyArray<PendingSound>,
  shiftMs: number,
): PendingSound[] {
  return sounds
    .map((sound) => ({ ...sound, delayMs: sound.delayMs + shiftMs }))
    .sort((a, b) => a.delayMs - b.delayMs);
}

/** 上一批第一声的预定起响时刻（performance.now() 时基）；undefined = 本会话还没播过 */
let lastBatchStartMs: number | undefined;

/**
 * 播放一批待播音效（matchSounds 的输出）：逐条按各自的延迟排程。
 * 上下文没解锁、页面不可见、音效开关关闭、音还没解码完：直接跳过，
 * 不排队补播。
 */
export function playSounds(sounds: ReadonlyArray<PendingSound>): void {
  try {
    if (!soundEffectEnabled) {
      return;
    }
    // 页面不可见时不播新的音（回到前台由 audioContext 恢复上下文）
    if (document.visibilityState !== "visible") {
      return;
    }
    if (sounds.length === 0) {
      return;
    }
    const out = soundEffectOutput();
    if (out === undefined) {
      return;
    }
    // 两批最小间隔：距上一批第一声不足 120 毫秒时，整批统一加同一个
    // 平移量（批内相对延迟不变）并按有效起播时刻排序——提醒音在发牌声
    // 之后等规则靠 matchSounds 的延迟保证，平移不打破它；上一批的起响时刻
    // 记下本批第一声（排序后最早的）被排定的绝对时刻
    const nowMs = performance.now();
    const shiftMs =
      lastBatchStartMs === undefined
        ? 0
        : batchShiftMs(lastBatchStartMs, nowMs);
    const shifted = shiftBatch(sounds, shiftMs);
    lastBatchStartMs = nowMs + shifted[0].delayMs;
    for (const sound of shifted) {
      playOne(out, sound);
    }
  } catch {
    // 播放层的任何异常都吞掉
  }
}

/**
 * 播一声界面音（清单 27、28：按钮按下、点了不能出的牌）：由界面动作
 * 直接触发，不经过「对局状态 → 待播音效列表」。受音效开关约束，开关关闭
 * 时不播；上下文没解锁、音没解码完就跳过，任何异常吞掉。界面音不是谁的
 * 动作，待播项按「我」的视角基准构造（pendingSound，与对局里的待播项
 * 同一条通路：不低通、压低标记取自音效表）；变体、音高与音量的抖动照走
 * 同一套丰富度机制（applyRichness）。
 */
export function playUiSound(id: SoundId): void {
  if (!soundEffectEnabled) {
    return;
  }
  try {
    playOne(
      soundEffectOutput(),
      applyRichness(
        pendingSound({ id, delayMs: 0, fromMe: true, pan: 0 }),
        Math.random,
      ),
    );
  } catch {
    // 界面音同样绝不影响界面流程
  }
}

/**
 * 切换音效开关：关闭——立刻停掉正在播（含已排程未起）的音效，之后
 * playSounds / playUiSound 都不再出声；打开——播一声确认（复用按钮按下音，
 * 不必加文件）。重复设置同值时不动（幂等，不重复播确认音）。
 */
export function setSoundEffectEnabled(enabled: boolean): void {
  if (enabled === soundEffectEnabled) {
    return;
  }
  soundEffectEnabled = enabled;
  if (!enabled) {
    stopAllSoundEffects();
    return;
  }
  playUiSound("uiClick");
}

/** 停掉全部已排程 / 正在播的音效（stop 对未起声的排程同样取消它），
 *  并逐条取消尚未触发的压低通知——被停掉的排程音不再让音乐压低 */
function stopAllSoundEffects(): void {
  for (const voice of activeVoices) {
    stopVoice(voice);
  }
  activeVoices.length = 0;
}

// ===== 压低音乐的通知 =====

/** 压低事件监听者：收到（起播延迟毫秒、音效时长毫秒） */
type MusicDuckListener = (delayMs: number, durationMs: number) => void;

const musicDuckListeners: MusicDuckListener[] = [];

/**
 * 订阅压低事件（音乐侧）：带「压低音乐」标记的音效被排程时通知音乐侧压低。
 * 只在音效真正起播（各层都有解码缓冲、通过门闸）时通知；音乐模块在加载时
 * 注册一次。
 */
export function onMusicDuck(listener: MusicDuckListener): void {
  musicDuckListeners.push(listener);
}

/** 通知全部压低监听者（监听者内部吞异常，这里不再兜一层） */
function notifyMusicDuck(delayMs: number, durationMs: number): void {
  for (const listener of musicDuckListeners) {
    listener(delayMs, durationMs);
  }
}

/** 停一条音效：取消它尚未触发的压低通知计时器，再停掉全部层的源（stop 对
 *  未起声的排程同样取消它）——发声上限挤掉最旧一条、开关关、切后台都走这，
 *  不再为一条已经停掉的音效压低音乐 */
function stopVoice(voice: ActiveVoice): void {
  if (voice.duckTimer !== undefined) {
    window.clearTimeout(voice.duckTimer);
    voice.duckTimer = undefined;
  }
  for (const source of voice.sources) {
    try {
      source.stop();
    } catch {
      // 已停止等：吞掉
    }
  }
  voice.sources.length = 0;
}

/**
 * 到起播时刻再通知压低：带「压低音乐」标记的音效常有延迟（胜负在最后
 * 一张牌的声音之后、提醒音在事件音播完之后），排程瞬间就通知会让音乐提前
 * 压低并保持到窗口结束。按排程延迟排一个 setTimeout（挂在条目上，见
 * ActiveVoice.duckTimer，随条目停掉而取消），到起播时刻才通知（窗口时长
 * 仍取音效表的 durationMs）；延迟 0 的照旧立即通知。
 */
function scheduleDuckNotify(
  voice: ActiveVoice,
  delayMs: number,
  durationMs: number,
): void {
  if (delayMs <= 0) {
    notifyMusicDuck(0, durationMs);
    return;
  }
  const timer = window.setTimeout(() => {
    voice.duckTimer = undefined;
    notifyMusicDuck(0, durationMs);
  }, delayMs);
  voice.duckTimer = timer;
}

/**
 * 记录一条待播项的层源组：播完（含被停掉）的源自动移出组、空组移出
 * 队列；在播 / 已排程的条数超过 8 时停掉最旧一条的全部层——复合音的各层
 * 一起算一条、一起停，队头即最旧（数组按加入序排）；被挤掉那条的压低
 * 通知计时器随 stopVoice 一并取消。
 */
function trackVoice(voice: ActiveVoice): void {
  if (voice.sources.length === 0) {
    return;
  }
  for (let i = activeVoices.length - 1; i >= 0; i -= 1) {
    if (activeVoices[i].sources.length === 0) {
      activeVoices.splice(i, 1);
    }
  }
  activeVoices.push(voice);
  while (activeVoices.length > MAX_CONCURRENT_VOICES) {
    const oldest = activeVoices.shift();
    if (oldest === undefined) {
      break;
    }
    stopVoice(oldest);
  }
}

/** 排一条待播：整条音效的各层按各自偏移叠在同一时刻起（复合音），共享
 * 一条「声像 → 视角滤波 → 音量」的链进音效增益线 */
function playOne(
  out: { context: AudioContext; gain: GainNode } | undefined,
  sound: PendingSound,
): void {
  try {
    if (out === undefined) {
      return;
    }
    const entry = soundById(sound.id);
    // 按待播项的变体下标取；下标越界（表被改小等）回第一个变体
    const variant = entry.variants[sound.variantIndex] ?? entry.variants[0];
    if (variant === undefined) {
      return;
    }
    const layers: { buffer: AudioBuffer; layer: SoundLayer }[] = [];
    for (const layer of variant.layers) {
      const buffer = decodedAudio(layer.file);
      if (buffer === undefined) {
        // 该响的音还没解码完（或加载失败）：跳过，不排队补播
        return;
      }
      layers.push({ buffer, layer });
    }
    const ctx = out.context;
    const gain = out.gain;
    const startAt = ctx.currentTime + sound.delayMs / 1000;
    // 音量偏移（dB → 线性增益）：我的基准 +1.5、对手 −1.5，再叠随机抖动
    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 10 ** (sound.volumeDb / 20);
    voiceGain.connect(gain);
    // 链的入口（各层的声像线接到这一头）
    let head: AudioNode = voiceGain;
    // 对手闷一点：低通滤掉高频（不为对手另存文件）；我的不清淡
    if (!sound.fromMe) {
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = OPPONENT_LOWPASS_HZ;
      lowpass.connect(head);
      head = lowpass;
    }
    // 声像：没有立体声声像节点（老 Safari）就全部直连、居中，不另写兜底。
    // 两条线并进同一个链头：静态线恒为 pan（不带扫声像的条目、复合音里
    // 不扫的层走这条）；扫动线在整条带 panSweep 时才有——从 from 到 to
    // 按条目时长线性扫（清单 15 手牌轮换）。规格只说「呼」沿出牌方向扫：
    // 复合音里只有标记 sweeps 的层走扫动线、拍落层停在静态线；整条带扫
    // 声像而没有任何层标记时（单层条目）全部层一起扫
    let staticPan: StereoPannerNode | undefined;
    let sweepPan: StereoPannerNode | undefined;
    if (typeof ctx.createStereoPanner === "function") {
      staticPan = ctx.createStereoPanner();
      staticPan.pan.value = sound.pan;
      staticPan.connect(head);
      if (sound.panSweep !== undefined) {
        sweepPan = ctx.createStereoPanner();
        sweepPan.pan.setValueAtTime(sound.panSweep.from, startAt);
        sweepPan.pan.linearRampToValueAtTime(
          sound.panSweep.to,
          startAt + entry.durationMs / 1000,
        );
        sweepPan.connect(head);
      }
    }
    const anyLayerSweeps = layers.some(({ layer }) => layer.sweeps === true);
    // 层 → 声像线：标记了 sweeps 的层走扫动线（整条带扫声像时）；其余层
    // 走静态线；没有声像节点时全部直连链头
    const layerTarget = ({ layer }: { layer: SoundLayer }): AudioNode => {
      if (
        sweepPan !== undefined &&
        (layer.sweeps === true || !anyLayerSweeps)
      ) {
        return sweepPan;
      }
      return staticPan ?? head;
    };
    // 各层源收进同一组：一条待播项一起起、一起停（上限按「一条」计）
    const voice: ActiveVoice = { sources: [] };
    for (const item of layers) {
      const source = ctx.createBufferSource();
      source.buffer = item.buffer;
      // 音高偏移（半音数 → 播放速率倍率）：±4% 以内，时长随之略变，可忽略
      source.playbackRate.value = 2 ** (sound.pitchSemitones / 12);
      source.connect(layerTarget(item));
      source.start(startAt + item.layer.offsetMs / 1000);
      // 播完（含被停掉）移出组；组空了等 trackVoice 里清队
      voice.sources.push(source);
      source.onended = () => {
        const index = voice.sources.indexOf(source);
        if (index >= 0) {
          voice.sources.splice(index, 1);
        }
      };
    }
    // 带压低标记的音效到起播时刻再通知音乐侧压低（窗口按时长给）；计时器
    // 挂在条目上，这条音效被停（上限挤掉、开关关、切后台）时一并取消
    if (sound.duckMusic) {
      scheduleDuckNotify(voice, sound.delayMs, entry.durationMs);
    }
    trackVoice(voice);
  } catch {
    // 排程抛错（上下文已关闭等）：吞掉
  }
}

// 页面可见性（模块加载时安装一次）：切到后台停掉全部在播 / 已排程的音效
//（含未触发的压低通知——「页面不可见时不播新的音」之外，已起 / 已排程的
// 也一并停掉，规格验收「页面切到后台立刻停」）；回前台恢复上下文在
// audioContext、音乐的暂停在 musicPlayer
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      stopAllSoundEffects();
    }
  });
}
