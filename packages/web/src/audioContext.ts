import { SOUND_CATALOG } from "./soundCatalog";
import { SILENCE_THRESHOLD, trimLeadingSilence } from "./trimLeadingSilence";

// 页面级音频引擎（照 unoClient.ts 的模块导出写法）：持有唯一的 AudioContext
// 与挂在其上的三条增益线——主增益（masterGain，直连输出设备）、音效增益
// （soundEffectGain）、音乐增益（musicGain，初始 0，音量自动化全部由
// musicPlayer 写）。整个应用共用这一个上下文：音效播放器（soundPlayer.ts）、
// 背景音乐播放器（musicPlayer.ts）与试听路由（#/sounds）都从这里拿输出口，
// 本模块不含任何「什么时候响什么」的规则。
//
// 解锁：unlockSounds 必须在「建房 / 单机 / 加入房间」按钮点击处理函数的调用
// 栈里同步调用（Safari 要求在手势内创建并恢复，不能提前、不能放定时器），
// 首次调用时创建上下文、接好三条增益线并开始音效预加载；模块加载时另装
// 一次性的 pointerdown / keydown 手势兜底——刷新后直接落在房间页时没有按钮
// 点击可蹭，第一次手势也能解锁。重复调用安全（已解锁时只试着恢复）。
//
// 可见性：回到前台（以及 iOS 恢复不了时的下一次点击）若上下文挂起就恢复，
// 不主动挂起；切到后台停音效在 soundPlayer、音乐暂停在 musicPlayer，各自监听。
//
// 下载与解码：loadAudio 一个入口（音效、音乐与试听页共用）——fetch →
// arrayBuffer → decodeAudioData，结果按文件路径缓存一份（同一文件只下载
// 解码一次），失败的文件本次会话记忆、不再试，并发的同文件请求合并成一次。
// 音效在解码后裁掉起始静音（MP3 编码预填充 + 素材起始静音，见
// trimLeadingSilence.ts），音乐不裁——裁不裁由调用方给选项。音效的预加载
// （按音效表顺序，表序即优先级）与结束信号（whenSoundsLoaded）也在这。
//
// 任何音频异常（初始化失败、被浏览器拦截、下载失败、解码失败、恢复失败）
// 都在本模块内吞掉，不向调用方抛、不留未捕获的 rejection，绝不影响对局。

let context: AudioContext | undefined;
let soundEffectGain: GainNode | undefined;
let masterGain: GainNode | undefined;
let musicGain: GainNode | undefined;
let preloadStarted = false;
/** 预加载结束的信号（试听路由「等加载完再播」用；undefined = 还没开始） */
let preloadDone: Promise<void> | undefined;
let visibilityHooked = false;
/** 解码好的音频缓冲，按文件路径索引 */
const buffers = new Map<string, AudioBuffer>();
/** 加载失败的文件 → 失败原因：本次会话不再试（安静，不重试） */
const failedFiles = new Map<string, LoadAudioFailureReason>();

// ===== 上下文创建通知 =====

/** 上下文创建监听者：无参数通知（音乐侧拿到输出口自己重算） */
type ContextCreatedListener = () => void;

const contextCreatedListeners: ContextCreatedListener[] = [];
let contextCreatedNotified = false;

/**
 * 订阅「上下文已创建」（音乐侧用）：unlockSounds 首次创建 AudioContext 后
 * 通知（解锁之前订阅的通知会在解锁后补发；解锁之后订阅的立即补发）。
 * 音乐模块在加载时注册，用于开始下载曲目并重算目标。
 */
export function onContextCreated(listener: ContextCreatedListener): void {
  contextCreatedListeners.push(listener);
  if (contextCreatedNotified) {
    listener();
  }
}

// ===== 输出口 =====

/**
 * 音效侧的输出口：soundPlayer 把待播项排到这条增益线上。上下文还没解锁时
 * 返回 undefined（调用方维持安静）。
 */
export function soundEffectOutput():
  { context: AudioContext; gain: GainNode } | undefined {
  if (context === undefined || soundEffectGain === undefined) {
    return undefined;
  }
  return { context, gain: soundEffectGain };
}

/**
 * 音乐侧的输出口：上下文还没解锁时返回 undefined（musicPlayer 拿到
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
 * 音乐增益线，否则音乐模块的音量自动化会把试听音一起压掉。上下文还没解锁
 * 时返回 undefined。
 */
export function masterOutput():
  { context: AudioContext; destination: AudioNode } | undefined {
  if (context === undefined || masterGain === undefined) {
    return undefined;
  }
  return { context, destination: masterGain };
}

/** 已解码的音频缓冲（下载解码的缓存）：没有 / 还在下载 / 失败时 undefined */
export function decodedAudio(file: string): AudioBuffer | undefined {
  return buffers.get(file);
}

// ===== 解锁 =====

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
 * 创建并解锁 AudioContext，接好三条增益线，开始音效预加载并通知订阅者。
 * 必须在「建房 / 单机 / 加入房间」按钮点击处理函数的调用栈里同步调用；
 * 重复调用安全（已解锁时只试着恢复）。任何异常吞掉，不影响进入房间。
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
      // 音乐增益线：初始 0，音量自动化全部由 musicPlayer 写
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

/** 上下文挂起就恢复（不主动挂起）；失败吞掉 */
function resumeIfSuspended(): void {
  if (context?.state === "suspended") {
    context.resume().catch(() => {});
  }
}

/** 页面可见性：回前台恢复挂起的上下文；iOS 恢复不了时下一次点击再恢复
 * （切后台停音效在 soundPlayer、音乐暂停在 musicPlayer） */
function hookPageVisibility(): void {
  if (visibilityHooked) {
    return;
  }
  visibilityHooked = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      resumeIfSuspended();
    }
  });
  document.addEventListener("pointerdown", resumeIfSuspended);
}

/**
 * 首次手势兜底：模块加载时安装一次性的 pointerdown 与 keydown 监听，第一次
 * 手势就在调用栈内 unlockSounds（幂等）——刷新后直接落在房间页时没有
 * 「建房 / 加入」按钮的点击可蹭，靠这里创建上下文、预加载、通知音乐开始
 * 下载。原有的按钮内调用保留（先到先解锁，这里再调一次无害）。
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

// ===== 下载与解码 =====

/**
 * 等预加载完成（全部音效文件按表序下载并解码结束）：失败也 resolve，
 * 永不 reject。供试听路由（#/sounds）用——首次点击后先等加载再播，否则
 * 那一声因「未解码完就跳过」而永远不响。对局路径不等它，行为不变。
 * 还没解锁（没调用过 unlockSounds）时立即 resolve。
 */
export function whenSoundsLoaded(): Promise<void> {
  return preloadDone ?? Promise.resolve();
}

/** 按音效表顺序预加载（表序即优先级：发牌声、高频出牌声在表头；每条音效
 *  的全部变体都预加载，出牌声四个变体随机选；音效解码后裁起始静音） */
function startPreload(): void {
  const ctx = context;
  if (ctx === undefined) {
    return;
  }
  let chain: Promise<void> = Promise.resolve();
  for (const entry of SOUND_CATALOG) {
    for (const variant of entry.variants) {
      for (const layer of variant.layers) {
        chain = chain.then(async () => {
          await loadAudio(ctx, layer.file, { trimLeadingSilence: true });
        });
      }
    }
  }
  // chain 不被 await：预加载是后台活动，链上每个文件各自吞错。
  // 结束信号交给 whenSoundsLoaded；loadAudio 从不 reject，再兜一层 catch
  // 兑现「永不 reject」的承诺
  preloadDone = chain.catch(() => {});
}

/** loadAudio 的失败原因：missing = 文件不存在（下载响应非 2xx，未下载的
 *  候选曲目等），failed = 下载或解码出错 */
export type LoadAudioFailureReason = "missing" | "failed";

/** loadAudio 的结果：成功带解码（音效已裁起始静音）后的缓冲 */
export type LoadAudioResult =
  | { ok: true; buffer: AudioBuffer }
  | { ok: false; reason: LoadAudioFailureReason };

/** loadAudio 的选项：音效传 trimLeadingSilence，解码后裁掉起始静音再入缓存 */
export interface LoadAudioOptions {
  trimLeadingSilence?: boolean;
}

/** 下载解码进行中的文件 → 进行中的请求：并发的同文件调用合并成一次 */
const pendingFiles = new Map<string, Promise<LoadAudioResult>>();

/**
 * 下载并解码一个音频文件（音效与音乐、试听页共用这一个入口）：结果按文件
 * 路径缓存（命中直接返回、不再下载），失败（缺文件、下载或解码出错）本次
 * 会话记忆、再调直接返回同因失败，下载中的同文件调用合并成一次。音效传
 * trimLeadingSilence 在解码后裁掉起始静音（音乐不裁）。从不 reject。
 */
export function loadAudio(
  context: AudioContext,
  file: string,
  options: LoadAudioOptions = {},
): Promise<LoadAudioResult> {
  const cached = buffers.get(file);
  if (cached !== undefined) {
    return Promise.resolve({ ok: true, buffer: cached });
  }
  const failed = failedFiles.get(file);
  if (failed !== undefined) {
    return Promise.resolve({ ok: false, reason: failed });
  }
  const pending = pendingFiles.get(file);
  if (pending !== undefined) {
    return pending;
  }
  const request = loadFreshAudio(context, file, options);
  pendingFiles.set(file, request);
  return request;
}

/** 真正发起一次下载解码（缓存未命中且没有进行中的请求才会走到） */
async function loadFreshAudio(
  context: AudioContext,
  file: string,
  options: LoadAudioOptions,
): Promise<LoadAudioResult> {
  try {
    const response = await fetch(file);
    if (!response.ok) {
      failedFiles.set(file, "missing");
      return { ok: false, reason: "missing" };
    }
    const audioData = await response.arrayBuffer();
    const decoded = await context.decodeAudioData(audioData);
    const buffer =
      options.trimLeadingSilence === true
        ? trimDecodedBuffer(context, decoded)
        : decoded;
    if (buffer === undefined) {
      // 全静音：整段裁掉，当没有这个文件
      failedFiles.set(file, "failed");
      return { ok: false, reason: "failed" };
    }
    buffers.set(file, buffer);
    return { ok: true, buffer };
  } catch {
    failedFiles.set(file, "failed");
    // 下载、解码失败：本次会话安静，不重试
    return { ok: false, reason: "failed" };
  } finally {
    pendingFiles.delete(file);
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

hookFirstGesture();
