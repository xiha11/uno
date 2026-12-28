import { applyRichness } from "./matchSounds";
import { type PendingSound } from "./pendingSound";
import { SOUND_CATALOG, soundById, type SoundId } from "./soundCatalog";
import { SILENCE_THRESHOLD, trimLeadingSilence } from "./trimLeadingSilence";

// 页面级音频单例（照 unoClient.ts 的模块导出写法）：持有唯一的 AudioContext、
// 解码好的 AudioBuffer（按文件名索引）、一条音效增益线和一条主增益线
// （音乐增益线留给 #46，共用这一个 AudioContext）。
//
// 解锁：unlockSounds 必须在「建房 / 单机 / 加入房间」按钮点击处理函数的调用
// 栈里同步调用（Safari 要求在手势内创建并恢复，不能提前、不能放定时器），
// 首次调用时创建上下文并开始预加载。
//
// 预加载：fetch + decodeAudioData，按音效表顺序加载（发牌声、高频的出牌声
// 优先）；解码后裁掉开头的静音（MP3 编码预填充 + 素材起始静音，见
// trimLeadingSilence.ts）。下载失败本次会话不再试。whenSoundsLoaded 给
// 试听路由等预加载结束（失败也 resolve）；对局路径不等它。
//
// 播放：playSounds 接收「对局状态 → 待播音效列表」的输出，逐条按延迟排程；
// 该响的音还没解码完就直接跳过，不排队补播。任何音频异常（初始化失败、被
// 浏览器拦截、下载失败、解码失败、播放抛错）都在本模块内吞掉，不向调用方
// 抛、不留未捕获的 rejection，绝不影响对局。
//
// 页面不可见时不播新的音；回到前台（以及 iOS 恢复不了时的下一次点击）若
// 上下文挂起就恢复，不主动挂起。
//
// 音效开关（#45）：setSoundEffectEnabled 关闭时立刻停掉全部在播 / 已排程的音效源、
// 门闸落下的（playSounds、playUiSound 都不再出声）；打开时播一声确认
// （复用按钮按下音）。开关的持久化与界面在 soundSettingsStore / SoundToggles。
//
// 音乐（#46）：一条独立的音乐增益线 musicGain（与音效共用同一个
// AudioContext，挂在主增益上，初始 0），由 musicPlayer.ts 持有源节点与音量
// 自动化——本模块只提供输出口（musicOutput / masterOutput）与压低事件
// （带压低标记的音效开始排程时经 onMusicDuck 的监听者通知音乐侧）。
//
// 两批最小间隔与同时发声上限（#40）：新一批的第一声不早于上一批第一声
// 之后 120 毫秒（batchShiftMs 纯函数判定，界面音不受它约束）；在播 /
// 已排程的待播项超过 8 条时停掉最旧一条的全部层。这两条是跨调度的状态，
// 只放在本模块；纯函数 matchSounds 保持无状态。

let context: AudioContext | undefined;
let soundEffectGain: GainNode | undefined;
let masterGain: GainNode | undefined;
let musicGain: GainNode | undefined;
let preloadStarted = false;
/** 预加载结束的信号（试听路由「等加载完再播」用；undefined = 还没开始） */
let preloadDone: Promise<void> | undefined;
let visibilityHooked = false;
/** 音效开关（#45）：关闭时立刻停掉在播的音效、之后不再播；初值开，
 *  真实状态由开关 store 在模块加载时用 setSoundEffectEnabled 对齐 */
let soundEffectEnabled = true;
/** 解码好的音频缓冲，按文件路径索引 */
const buffers = new Map<string, AudioBuffer>();
/** 加载失败的文件：本次会话不再试（下载失败本次会话安静） */
const failedFiles = new Set<string>();
/** 已排程 / 正在播的音效（一条待播项一组层源，一起起、一起停；#45 停音、
 *  #40 上限都按「一条」计，不按层计） */
const activeVoices: AudioBufferSourceNode[][] = [];

/** 对手出牌的低通截止频率：「闷一点」用低通实现，不为对手另存一套文件 */
const OPPONENT_LOWPASS_HZ = 2000;

// ===== 同时发声上限与两批最小间隔（#40）=====
// 这两条是跨调度的状态，只放在播放器里；纯函数 matchSounds 保持无状态。

/** 同时发声上限（条）：在播 / 已排程的待播项超过 8 条时停掉最旧那条的
 *  全部层（规格的「8 个声音」按一条音效计，不按层计——复合音的各层一起
 *  算一条，否则一批「出 +4 + 罚摸」就会把自己的拍落层挤掉） */
const MAX_CONCURRENT_VOICES = 8;

/** 相邻两批的最小间隔（毫秒）：新一批的第一声不早于上一批第一声之后 120
 *  毫秒（AI 连续快速行动时两批不同时起响） */
export const BATCH_MIN_GAP_MS = 120;

/**
 * 两批最小间隔的判定（纯函数，#40）：距上一批第一声的预定起响不足 120 毫秒
 * 时，返回还要把这一批的第一声往后推多少毫秒；已经隔够了返回 0。时基由
 * 调用方定（播放器用 performance.now()），本函数只做减法。「上一批起响
 * 时刻」取上一批第一声被排定的绝对时刻（含它自己被推后的量）。
 */
export function batchShiftMs(lastBatchStartMs: number, nowMs: number): number {
  const earliest = lastBatchStartMs + BATCH_MIN_GAP_MS;
  return nowMs >= earliest ? 0 : earliest - nowMs;
}

/**
 * 整批平移（纯函数，#40 的两批最小间隔）：批内每条的延迟都加同一个平移量
 * （批内相对延迟不变），再按有效起播时刻（delayMs）升序排序返回新数组、
 * 不修改入参。平移的是整批而不是第一条——第一条被推后时，提醒音等后面
 * 的条目要一起往后挪，不然提醒会在发牌声之前响、胜负的 300 毫秒也被压缩。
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

type AudioContextConstructor = typeof AudioContext;

/** AudioContext 构造器：新标准优先，老 Safari 用带前缀的 webkitAudioContext；
 * 都没有就返回 undefined，整个模块静默 */
function audioContextConstructor(): AudioContextConstructor | undefined {
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextConstructor })
      .webkitAudioContext
  );
}

/**
 * 创建并解锁 AudioContext，开始预加载。必须在「建房 / 单机 / 加入房间」
 * 按钮点击处理函数的调用栈里同步调用；重复调用安全（已解锁时只试着恢复）。
 * 任何异常吞掉，不影响进入房间。
 */
export function unlockSounds(): void {
  try {
    if (context === undefined) {
      const Ctor = audioContextConstructor();
      if (Ctor === undefined) {
        return;
      }
      context = new Ctor();
      masterGain = context.createGain();
      masterGain.connect(context.destination);
      soundEffectGain = context.createGain();
      soundEffectGain.connect(masterGain);
      // 音乐增益线（#46）：初始 0，音量自动化全部由 musicPlayer 写
      musicGain = context.createGain();
      musicGain.gain.value = 0;
      musicGain.connect(masterGain);
      hookPageVisibility();
    }
    if (context.state === "suspended") {
      // 被浏览器拦截（不在手势里）等情况：吞掉，等下次点击
      context.resume().catch(() => {});
    }
    if (!preloadStarted) {
      preloadStarted = true;
      startPreload();
    }
    // 首次创建上下文：通知音乐侧开始下载并重算（刷新后直接落在房间页时，
    // updateMusic 在解锁前已经跑过一次、拿不到输出口，等这次才真正开始）
    if (!contextCreatedNotified) {
      contextCreatedNotified = true;
      for (const listener of contextCreatedListeners) {
        listener();
      }
    }
  } catch {
    // 初始化失败：整个模块静默
  }
}

/**
 * 等预加载完成（全部文件按表序下载并解码结束）：失败也 resolve，永不 reject。
 * 供试听路由（#/sounds）用——首次点击后先等加载再播，否则那一声因下面的
 * 「未解码完就跳过」而永远不响。对局路径不等它，行为不变。还没解锁（没调用
 * 过 unlockSounds）时立即 resolve。
 */
export function whenSoundsLoaded(): Promise<void> {
  return preloadDone ?? Promise.resolve();
}

/** 上下文创建监听者：无参数通知（音乐侧拿到输出口自己重算） */
type ContextCreatedListener = () => void;

const contextCreatedListeners: ContextCreatedListener[] = [];
let contextCreatedNotified = false;

/**
 * 订阅「上下文已创建」（#46 / 审查 c6）：unlockSounds 首次创建 AudioContext
 * 后通知（解锁之前订阅的通知会在解锁后补发；解锁之后订阅的立即补发）。
 * 音乐模块在加载时注册，用于开始下载曲目并重算目标。
 */
export function onContextCreated(listener: ContextCreatedListener): void {
  contextCreatedListeners.push(listener);
  if (contextCreatedNotified) {
    listener();
  }
}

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
    if (context === undefined || soundEffectGain === undefined) {
      return;
    }
    // 页面不可见时不播新的音（回到前台由 visibilitychange 恢复）
    if (document.visibilityState !== "visible") {
      return;
    }
    if (sounds.length === 0) {
      return;
    }
    // 两批最小间隔（#40）：距上一批第一声不足 120 毫秒时，整批统一加同一
    // 个平移量（批内相对延迟不变）并按有效起播时刻排序——提醒音在发牌声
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
      playOne(sound);
    }
  } catch {
    // 播放层的任何异常都吞掉
  }
}

/**
 * 播一声界面音（#45 清单 27、28：按钮按下、点了不能出的牌）：由界面动作
 * 直接触发，不经过「对局状态 → 待播音效列表」。受音效开关约束，开关关闭
 * 时不播；上下文没解锁、音没解码完就跳过，任何异常吞掉。界面音不是谁的
 * 动作，视角按「我」处理（不低通）；变体、音高与音量的抖动照走同一套
 * 丰富度机制（applyRichness，与对局里的待播项同一条通路）。
 */
export function playUiSound(id: SoundId): void {
  if (!soundEffectEnabled) {
    return;
  }
  try {
    playOne(
      applyRichness(
        {
          id,
          delayMs: 0,
          variantIndex: 0,
          pitchSemitones: 0,
          pan: 0,
          volumeDb: 0,
          fromMe: true,
          duckMusic: false,
        },
        Math.random,
      ),
    );
  } catch {
    // 界面音同样绝不影响界面流程
  }
}

/**
 * 切换音效开关（#45）：关闭——立刻停掉正在播（含已排程未起）的音效，之后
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
 *  并取消尚未触发的压低通知——被停掉的排程音不再让音乐压低 */
function stopAllSoundEffects(): void {
  for (const timer of pendingDuckTimers) {
    window.clearTimeout(timer);
  }
  pendingDuckTimers.clear();
  for (const voice of activeVoices) {
    for (const source of voice) {
      try {
        source.stop();
      } catch {
        // 已停止等：吞掉
      }
    }
  }
  activeVoices.length = 0;
}

/**
 * 音乐侧的输出口（#46）：音乐还没解锁时返回 undefined（musicPlayer 拿到
 * undefined 就维持安静，等下一次 sync 再取）。
 */
export function musicOutput():
  { context: AudioContext; gain: GainNode } | undefined {
  if (context === undefined || musicGain === undefined) {
    return undefined;
  }
  return { context, gain: musicGain };
}

/**
 * 主增益输出口：给试听路由（#/sounds）接自己的增益线用——候选曲目不能挂
 * 音乐增益线，否则音乐模块的音量自动化会把试听音一起压掉。音乐还没解锁时
 * 返回 undefined。
 */
export function masterOutput():
  { context: AudioContext; destination: AudioNode } | undefined {
  if (context === undefined || masterGain === undefined) {
    return undefined;
  }
  return { context, destination: masterGain };
}

/** 压低事件监听者：收到（起播延迟毫秒、音效时长毫秒） */
type MusicDuckListener = (delayMs: number, durationMs: number) => void;

const musicDuckListeners: MusicDuckListener[] = [];

/**
 * 订阅压低事件（#46）：带「压低音乐」标记的音效被排程时通知音乐侧压低。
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

/** 尚未触发的压低通知（setTimeout 句柄）：停音（开关关、页面隐藏）时取消 */
const pendingDuckTimers = new Set<number>();

/**
 * 到起播时刻再通知压低（审查 c9）：带「压低音乐」标记的音效常有延迟
 * （胜负在最后一张牌的声音之后、提醒音在事件音播完之后），排程瞬间就通知
 * 会让音乐提前压低并保持到窗口结束。按排程延迟排一个 setTimeout，到起播
 * 时刻才通知（窗口时长仍取音效表的 durationMs）；延迟 0 的照旧立即通知。
 * 停掉全部音效（stopAllSoundEffects）时一并取消，被取消的排程音不再通知。
 */
function notifyMusicDuckAtStart(delayMs: number, durationMs: number): void {
  if (delayMs <= 0) {
    notifyMusicDuck(0, durationMs);
    return;
  }
  const timer = window.setTimeout(() => {
    pendingDuckTimers.delete(timer);
    notifyMusicDuck(0, durationMs);
  }, delayMs);
  pendingDuckTimers.add(timer);
}

/**
 * 记录一条待播项的层源组（#40）：播完（含被停掉）的源自动移出组、空组移出
 * 队列；在播 / 已排程的条数超过 8 时停掉最旧一条的全部层——复合音的各层
 * 一起算一条、一起停，队头即最旧（数组按加入序排）。
 */
function trackVoice(voice: AudioBufferSourceNode[]): void {
  if (voice.length === 0) {
    return;
  }
  for (let i = activeVoices.length - 1; i >= 0; i -= 1) {
    if (activeVoices[i].length === 0) {
      activeVoices.splice(i, 1);
    }
  }
  activeVoices.push(voice);
  while (activeVoices.length > MAX_CONCURRENT_VOICES) {
    const oldest = activeVoices.shift();
    if (oldest === undefined) {
      break;
    }
    for (const source of oldest) {
      try {
        source.stop();
      } catch {
        // 已停止等：吞掉
      }
    }
  }
}

/** 排一条待播：整条音效的各层按各自偏移叠在同一时刻起（复合音），共享
 * 一条「声像 → 视角滤波 → 音量」的链进音效增益线 */
function playOne(sound: PendingSound): void {
  try {
    const entry = soundById(sound.id);
    // 按待播项的变体下标取；下标越界（表被改小等）回第一个变体
    const variant = entry.variants[sound.variantIndex] ?? entry.variants[0];
    if (variant === undefined) {
      return;
    }
    const layers: { buffer: AudioBuffer; offsetMs: number }[] = [];
    for (const layer of variant.layers) {
      const buffer = buffers.get(layer.file);
      if (buffer === undefined) {
        // 该响的音还没解码完（或加载失败）：跳过，不排队补播
        return;
      }
      layers.push({ buffer, offsetMs: layer.offsetMs });
    }
    const ctx = context;
    const gain = soundEffectGain;
    if (ctx === undefined || gain === undefined) {
      return;
    }
    const startAt = ctx.currentTime + sound.delayMs / 1000;
    // 音量偏移（dB → 线性增益）：我的基准 +1.5、对手 −1.5，再叠随机抖动
    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 10 ** (sound.volumeDb / 20);
    voiceGain.connect(gain);
    // 链的入口（各层 source 接到这一头）
    let head: AudioNode = voiceGain;
    // 对手闷一点：低通滤掉高频（#39，不为对手另存文件）；我的不清淡
    if (!sound.fromMe) {
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = OPPONENT_LOWPASS_HZ;
      lowpass.connect(head);
      head = lowpass;
    }
    // 声像：没有立体声声像节点（老 Safari）就居中，不另写兜底。
    // panFrom/panTo 成对给出时（#41 清单 15 手牌轮换）在整条时长内从
    // panFrom 线性扫到 panTo；否则恒为 pan 不扫动
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      if (sound.panFrom !== undefined && sound.panTo !== undefined) {
        panner.pan.setValueAtTime(sound.panFrom, startAt);
        panner.pan.linearRampToValueAtTime(
          sound.panTo,
          startAt + entry.durationMs / 1000,
        );
      } else {
        panner.pan.value = sound.pan;
      }
      panner.connect(head);
      head = panner;
    }
    // 各层源收进同一组：一条待播项一起起、一起停（#40 上限按「一条」计）
    const voice: AudioBufferSourceNode[] = [];
    for (const layer of layers) {
      const source = ctx.createBufferSource();
      source.buffer = layer.buffer;
      // 音高偏移（半音数 → 播放速率倍率）：±4% 以内，时长随之略变，可忽略
      source.playbackRate.value = 2 ** (sound.pitchSemitones / 12);
      source.connect(head);
      source.start(startAt + layer.offsetMs / 1000);
      // 播完（含被停掉）移出组；组空了等 trackVoice 里清队
      voice.push(source);
      source.onended = () => {
        const index = voice.indexOf(source);
        if (index >= 0) {
          voice.splice(index, 1);
        }
      };
    }
    // 带压低标记的音效到起播时刻再通知音乐侧压低（#46，窗口按时长给）
    if (sound.duckMusic) {
      notifyMusicDuckAtStart(sound.delayMs, entry.durationMs);
    }
    trackVoice(voice);
  } catch {
    // 排程抛错（上下文已关闭等）：吞掉
  }
}

/** 按音效表顺序预加载（表序即优先级：发牌声、高频出牌声在表头；每条音效
 * 的全部变体都预加载，出牌声四个变体随机选） */
function startPreload(): void {
  let chain: Promise<void> = Promise.resolve();
  for (const entry of SOUND_CATALOG) {
    for (const variant of entry.variants) {
      for (const layer of variant.layers) {
        chain = chain.then(() => loadFile(layer.file));
      }
    }
  }
  // chain 不被 await：预加载是后台活动，链上每个文件各自吞错。
  // 结束信号交给 whenSoundsLoaded；loadFile 从不 reject，再兜一层 catch
  // 兑现「永不 reject」的承诺
  preloadDone = chain.catch(() => {});
}

/** 下载并解码一个音频文件，解码后裁掉起始静音再入索引 */
async function loadFile(file: string): Promise<void> {
  if (buffers.has(file) || failedFiles.has(file)) {
    return;
  }
  const ctx = context;
  if (ctx === undefined) {
    return;
  }
  try {
    const response = await fetch(file);
    if (!response.ok) {
      throw new Error(`音效下载失败：${response.status}`);
    }
    const audioData = await response.arrayBuffer();
    const decoded = await ctx.decodeAudioData(audioData);
    const trimmed = trimDecodedBuffer(ctx, decoded);
    if (trimmed === undefined) {
      // 全静音：整段裁掉，当没有这个文件
      failedFiles.add(file);
      return;
    }
    buffers.set(file, trimmed);
  } catch {
    failedFiles.add(file);
    // 下载、解码失败：本次会话安静，不重试
  }
}

/** 裁掉解码结果的起始静音：返回新缓冲（或原缓冲）；全静音返回 undefined */
function trimDecodedBuffer(
  ctx: AudioContext,
  decoded: AudioBuffer,
): AudioBuffer | undefined {
  const start = trimLeadingSilence(
    decoded.getChannelData(0),
    SILENCE_THRESHOLD,
  );
  if (start >= decoded.length) {
    return undefined;
  }
  if (start === 0) {
    return decoded;
  }
  const trimmed = ctx.createBuffer(
    decoded.numberOfChannels,
    decoded.length - start,
    decoded.sampleRate,
  );
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    trimmed
      .getChannelData(channel)
      .set(decoded.getChannelData(channel).subarray(start));
  }
  return trimmed;
}

/** 页面可见性：切到后台停掉全部在播 / 已排程的音效（含未触发的压低通知，
 *  音乐的暂停由 musicPlayer 自己的可见性监听处理）；回前台恢复挂起的上下文。
 *  iOS 恢复不了时下一次点击再恢复 */
function hookPageVisibility(): void {
  if (visibilityHooked) {
    return;
  }
  visibilityHooked = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      resumeIfSuspended();
    } else {
      // 后台：页面不可见时不播新的音（playSounds 的门闸），已起 / 已排程的
      // 也一并停掉（规格验收「页面切到后台立刻停」）
      stopAllSoundEffects();
    }
  });
  document.addEventListener("pointerdown", resumeIfSuspended);
}

/** 上下文挂起就恢复（不主动挂起）；失败吞掉 */
function resumeIfSuspended(): void {
  if (context?.state === "suspended") {
    context.resume().catch(() => {});
  }
}

/**
 * 首次手势解锁（审查 c6）：模块加载时安装一次性的 pointerdown 与 keydown
 * 监听，第一次手势就在调用栈内 unlockSounds（幂等）——刷新后直接落在
 * 房间页时没有建房 / 加入按钮的点击可蹭，靠这里创建上下文、预加载、通知
 * 音乐开始下载。原有的按钮内调用保留（先到先解锁，这里再调一次无害）。
 */
function hookFirstGesture(): void {
  if (typeof window === "undefined") {
    // 非浏览器环境（自动化测试等）：整个模块静默
    return;
  }
  const unlock = (): void => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
    unlockSounds();
  };
  window.addEventListener("pointerdown", unlock, { once: true });
  window.addEventListener("keydown", unlock, { once: true });
}

hookFirstGesture();
