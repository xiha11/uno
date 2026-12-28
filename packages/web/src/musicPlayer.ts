import type { RoomPageView } from "./roomPageView";
import { MUSIC_CATALOG } from "./musicCatalog";
import {
  musicTarget,
  type MusicDuckState,
  type MusicTarget,
} from "./musicTarget";
import { musicOutput, onContextCreated } from "./audioContext";
import { onMusicDuck } from "./soundPlayer";
import { SILENCE_THRESHOLD } from "./trimLeadingSilence";
import { nonSilentRange } from "./nonSilentRange";

// 背景音乐播放器（issue #46，规格 #33 背景音乐一节）：持有一个循环的
// AudioBufferSourceNode 与音量自动化，挂在 audioContext 的音乐增益线上（与
// 音效共用同一个 AudioContext，本模块不建上下文）。
//
// 目标音量全部来自纯函数 musicTarget：房间页的 useMusic hook 把页面形态与
// 音乐开关传进来（updateMusic），可见性、加载状态、压低状态由本模块自己
// 提供并触发重算——事件驱动，没有轮询循环：
// - 页面可见性变化（visibilitychange）→ 重算；切到后台时压低窗口作废，
//   音乐按后台目标（0、立即）停源——停源时记下缓冲内偏移，回前台从该偏移
//   起播并淡入（恢复暂停位置，不是从头播）；
// - 下载解码完成 → 重算（第一次可播从 0 淡入 1 秒）；
// - 上下文创建（soundPlayer 的首次手势解锁）→ 开始下载并重算；
// - 压低事件（soundPlayer 对带「压低音乐」标记音效的通知）→ 记下最晚结束
//   时刻（多条重叠以最晚的为准）、立刻重算压下去，结束时刻到再重算恢复。
//
// 播放管理：源一直在跑，目标变化只动增益线——压低 = 从当前值按 60 毫秒
// 斜坡到约 0.6，恢复 = 按 500 毫秒斜坡回 1，都不打断播放、不重播；重新
// 播放（从没有源到有源）才起源：从 0（或上次暂停的偏移）淡入到目标。
// 目标 0（开关关、结算、后台）按目标的淡变时长淡到 0 后才停源——后台是
// 真的停源，不只压增益。同一目标重算时不打断正在进行的淡变。
//
// 循环点：曲表的 loopStart / loopEnd 非 0 时用表值；0 表示自动——解码后
// 实测首尾非静音区间（nonSilentRange），不把 MP3 首尾的编码静音圈进循环。
//
// 下载时机：进入房间页（大厅或对局形态）后才开始，不阻塞首屏；失败本次
// 会话安静、不重试（下次刷新再试）；任何异常吞掉，绝不产生未捕获的错误。
// 断线、重连期间照常播——音乐是本地播放，与服务器无关。

let page: RoomPageView | undefined;
let musicEnabled = true;
/** 当前场景曲目的文件路径（结算为 undefined） */
let currentFile: string | undefined;
/** 已解码的音乐缓冲，按文件路径索引 */
const buffers = new Map<string, AudioBuffer>();
/** 加载失败的文件：本次会话不再试 */
const failedFiles = new Set<string>();
/** 正在下载解码中的文件（防重复发起） */
const pendingFiles = new Set<string>();
/** 当前循环源（淡出停源期间也保留引用，onended 里清掉） */
let source: AudioBufferSourceNode | undefined;
/** 已对该源排了 stop（淡出结束或立即停） */
let stopScheduled = false;
/** 源起播时的上下文时刻与起始偏移：算「现在播到哪」用 */
let startedAtCtxTime = 0;
let startedAtOffset = 0;
/** 起源用的循环区（秒）：算恢复偏移要在循环区内取模 */
let activeLoopStart = 0;
let activeLoopEnd = 0;
/** 停源时的缓冲内偏移（秒）：回前台 / 再播放时从这继续；undefined = 从头 */
let resumeOffsetSeconds: number | undefined;
/** 压低窗口的最晚结束时刻（AudioContext 时间，秒）；-1 = 无压低 */
let duckUntil = -1;
/** 上次应用的目标里压低是否在进行（用于推导「刚结束」的恢复态） */
let appliedDuck = false;
/** 上次应用的目标音量与淡变时长（同一目标不重复应用） */
let appliedVolume = -1;
let appliedFade = -1;
let visibilityHooked = false;
let duckEndTimer: number | undefined;

/**
 * 更新页面形态与音乐开关并重算目标（房间页的 useMusic hook 调用）。
 * 页面形态是大厅 / 对局时开始下载当前曲目（每会话每文件一次）；
 * 换了曲目时上一次停源的位置作废（对别的缓冲没有意义）。
 */
export function updateMusic(
  nextPage: RoomPageView | undefined,
  nextMusicEnabled: boolean,
): void {
  page = nextPage;
  musicEnabled = nextMusicEnabled;
  hookVisibility();
  const nextFile =
    page !== undefined ? (MUSIC_CATALOG[page]?.file ?? undefined) : undefined;
  if (nextFile !== currentFile) {
    resumeOffsetSeconds = undefined;
  }
  currentFile = nextFile;
  ensureLoaded();
  sync();
}

/** 按当前文件下载并解码（本会话内一次；失败不再试） */
function ensureLoaded(): void {
  const file = currentFile;
  if (
    file === undefined ||
    buffers.has(file) ||
    failedFiles.has(file) ||
    pendingFiles.has(file)
  ) {
    return;
  }
  const out = musicOutput();
  if (out === undefined) {
    // 还没解锁（上下文不存在）：不动「下载过」的标记，等下一次 updateMusic
    // 或 onContextCreated 的通知
    return;
  }
  pendingFiles.add(file);
  void loadFile(out.context, file);
}

async function loadFile(ctx: AudioContext, file: string): Promise<void> {
  try {
    const response = await fetch(file);
    if (!response.ok) {
      throw new Error(`音乐下载失败：${response.status}`);
    }
    const audioData = await response.arrayBuffer();
    const decoded = await ctx.decodeAudioData(audioData);
    buffers.set(file, decoded);
  } catch {
    // 下载、解码失败：本次会话安静，不重试
    failedFiles.add(file);
  } finally {
    pendingFiles.delete(file);
    sync();
  }
}

/** 循环点：表值非 0 覆盖，0 = 自动（解码后实测首尾非静音区间） */
function resolveLoopPoints(
  track: { loopStart: number; loopEnd: number },
  buffer: AudioBuffer,
): { loopStart: number; loopEnd: number } {
  const range = nonSilentRange(buffer.getChannelData(0), SILENCE_THRESHOLD);
  const wholeSilent = range.start >= buffer.length;
  const autoStartSeconds = wholeSilent ? 0 : range.start / buffer.sampleRate;
  const autoEndSeconds = wholeSilent
    ? buffer.duration
    : range.end / buffer.sampleRate;
  return {
    loopStart: track.loopStart > 0 ? track.loopStart : autoStartSeconds,
    loopEnd: track.loopEnd > 0 ? track.loopEnd : autoEndSeconds,
  };
}

/** 用当前曲表数据起一个循环源（offset 给出时从该缓冲内偏移起播）：成功返回 true */
function startSource(
  out: { context: AudioContext; gain: GainNode },
  offsetSeconds?: number,
): boolean {
  const track = page !== undefined ? MUSIC_CATALOG[page] : undefined;
  const buffer =
    currentFile !== undefined ? buffers.get(currentFile) : undefined;
  if (track === undefined || buffer === undefined) {
    return false;
  }
  const { loopStart, loopEnd } = resolveLoopPoints(track, buffer);
  const created = out.context.createBufferSource();
  created.buffer = buffer;
  created.loop = true;
  created.loopStart = loopStart;
  created.loopEnd = loopEnd;
  created.connect(out.gain);
  const offset = offsetSeconds ?? loopStart;
  created.start(0, offset);
  startedAtCtxTime = out.context.currentTime;
  startedAtOffset = offset;
  activeLoopStart = loopStart;
  activeLoopEnd = loopEnd;
  source = created;
  stopScheduled = false;
  return true;
}

/** 源此刻（或 at 时刻）播到缓冲内的位置：过了循环终点取模回循环区内 */
function playingOffsetSeconds(
  out: { context: AudioContext },
  at?: number,
): number {
  const now = at ?? out.context.currentTime;
  const elapsed = Math.max(0, now - startedAtCtxTime);
  const position = startedAtOffset + elapsed;
  const loopLength = activeLoopEnd - activeLoopStart;
  if (loopLength > 0 && position > activeLoopEnd) {
    return activeLoopStart + ((position - activeLoopStart) % loopLength);
  }
  return Math.min(Math.max(position, activeLoopStart), activeLoopEnd);
}

/** 立即停掉当前源并清引用（淡出途中目标又变回播放时用） */
function clearSource(): void {
  const stopped = source;
  source = undefined;
  stopScheduled = false;
  if (stopped === undefined) {
    return;
  }
  try {
    stopped.onended = null;
    stopped.stop();
    stopped.disconnect();
  } catch {
    // 已停止等：吞掉
  }
}

/** 在 at 时刻停掉当前源；onended 里清引用 */
function scheduleStop(at: number): void {
  const stopped = source;
  stopScheduled = true;
  if (stopped === undefined) {
    source = undefined;
    stopScheduled = false;
    return;
  }
  stopped.onended = () => {
    if (source === stopped) {
      source = undefined;
    }
    stopScheduled = false;
  };
  try {
    stopped.stop(at);
  } catch {
    source = undefined;
    stopScheduled = false;
  }
}

/** 由当前的压低窗口推导三态：进行中 / 刚结束（待恢复）/ 无 */
function duckState(out: {
  context: AudioContext;
  gain: GainNode;
}): MusicDuckState {
  const now = out.context.currentTime;
  if (duckUntil > now) {
    return "ducking";
  }
  if (appliedDuck) {
    return "recovering";
  }
  return "none";
}

/**
 * 把目标应用到源与增益线。源一直在跑时目标变化只动增益线（从当前值按
 * 目标的淡变时长斜坡——压低 60 毫秒、恢复 500 毫秒、场景 1 秒），不打断
 * 播放；重新播放（没有源，或收尾中的源要拉回来）才起源，从 0 淡入到目标。
 * 目标 0 按淡变时长淡到 0 后才停源，停源时记下缓冲内偏移供下次恢复。
 */
function applyTarget(
  out: { context: AudioContext; gain: GainNode },
  target: MusicTarget,
  duck: MusicDuckState,
): void {
  const now = out.context.currentTime;
  const param = out.gain.gain;
  if (target.targetVolume > 0) {
    // 源在跑且不在收尾：只动增益线；同一目标不重复应用（不打断进行中的淡变）
    if (source !== undefined && !stopScheduled) {
      if (
        target.targetVolume === appliedVolume &&
        target.fadeSeconds === appliedFade
      ) {
        rememberApplied(duck, target);
        return;
      }
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(
        target.targetVolume,
        now + target.fadeSeconds,
      );
      rememberApplied(duck, target);
      return;
    }
    if (source !== undefined) {
      // 淡出收尾途中目标又变回播放：旧源停掉，从暂停位置重新起一个
      clearSource();
    }
    if (!startSource(out, resumeOffsetSeconds)) {
      // 缓冲还没就绪等：什么都不记，下次重算再试
      return;
    }
    resumeOffsetSeconds = undefined;
    param.cancelScheduledValues(now);
    param.setValueAtTime(0, now);
    param.linearRampToValueAtTime(
      target.targetVolume,
      now + target.fadeSeconds,
    );
    rememberApplied(duck, target);
    return;
  }
  if (source === undefined) {
    rememberApplied(duck, target);
    return;
  }
  const fadingSame = stopScheduled && target.fadeSeconds === appliedFade;
  if (target.fadeSeconds === 0) {
    // 立即（后台）：记下位置后直接停源
    param.cancelScheduledValues(now);
    resumeOffsetSeconds = playingOffsetSeconds(out, now);
    scheduleStop(now);
  } else if (!fadingSame) {
    // 淡出后停源；已在同一时长的淡出中就不重排（避免拉长收尾）。
    // 恢复位置按淡出结束的时刻算——按现在算会停在淡变的中途
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(0, now + target.fadeSeconds);
    resumeOffsetSeconds = playingOffsetSeconds(out, now + target.fadeSeconds);
    scheduleStop(now + target.fadeSeconds + 0.05);
  }
  rememberApplied(duck, target);
}

function rememberApplied(duck: MusicDuckState, target: MusicTarget): void {
  appliedDuck = duck === "ducking";
  appliedVolume = target.targetVolume;
  appliedFade = target.fadeSeconds;
}

/** 重算目标并应用（全部事件路径都汇到这里） */
function sync(): void {
  const out = musicOutput();
  if (out === undefined) {
    return;
  }
  const state = duckState(out);
  const target = musicTarget({
    page,
    pageVisible: document.visibilityState === "visible",
    musicLoaded: currentFile !== undefined && buffers.has(currentFile),
    musicEnabled,
    duck: state,
  });
  applyTarget(out, target, state);
}

/** 压低事件（soundPlayer 通知带「压低音乐」标记的音效起播）：最晚结束为准 */
function handleDuck(delayMs: number, durationMs: number): void {
  const out = musicOutput();
  if (out === undefined) {
    return;
  }
  const end = out.context.currentTime + (delayMs + durationMs) / 1000;
  if (end > duckUntil) {
    duckUntil = end;
  }
  scheduleDuckEnd();
  sync();
}

/** 压低窗口结束时刻的重算：多条重叠时以最晚的结束为准（被更新的调度覆盖） */
function scheduleDuckEnd(): void {
  if (duckEndTimer !== undefined) {
    window.clearTimeout(duckEndTimer);
  }
  const out = musicOutput();
  if (out === undefined) {
    duckEndTimer = undefined;
    return;
  }
  const delayMs = Math.max(0, (duckUntil - out.context.currentTime) * 1000);
  duckEndTimer = window.setTimeout(() => {
    duckEndTimer = undefined;
    const current = musicOutput();
    // 期间可能又来了新的压低（结束时刻更晚）：那只重算，不清窗口
    if (current !== undefined && duckUntil <= current.context.currentTime) {
      duckUntil = -1;
    }
    sync();
  }, delayMs + 20);
}

function hookVisibility(): void {
  if (visibilityHooked) {
    return;
  }
  visibilityHooked = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      // 后台：压低窗口作废（回前台按目标恢复，不带着压低）；音乐由下面的
      // sync 按后台目标（0、立即）停源
      duckUntil = -1;
      if (duckEndTimer !== undefined) {
        window.clearTimeout(duckEndTimer);
        duckEndTimer = undefined;
      }
    }
    // 回前台：sync 按目标（1、1 秒淡入）从停源时的偏移恢复播放
    sync();
  });
}

// 音效侧首次手势解锁（audioContext 创建上下文）后：开始下载当前曲目并重算
// 目标——刷新后直接落在房间页时 updateMusic 已经跑过一次（那时还没有
// 上下文），等这次通知才真正开始下载与播放
onContextCreated(() => {
  ensureLoaded();
  sync();
});

// 播放器每排一条带「压低音乐」标记的音效就通知本模块（模块加载时注册一次）
onMusicDuck(handleDuck);
