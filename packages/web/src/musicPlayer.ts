import type { RoomPageView } from "./roomPageView";
import { MUSIC_CATALOG } from "./musicCatalog";
import {
  musicTarget,
  type MusicDuckState,
  type MusicTarget,
} from "./musicTarget";
import { musicOutput, onMusicDuck } from "./soundPlayer";

// 背景音乐播放器（issue #46，规格 #33 背景音乐一节）：持有一个循环的
// AudioBufferSourceNode 与音量自动化，挂在 soundPlayer 的音乐增益线上（与
// 音效共用同一个 AudioContext，本模块不建上下文）。
//
// 目标音量全部来自纯函数 musicTarget：房间页的 useMusic hook 把页面形态与
// 音乐开关传进来（updateMusic），可见性、加载状态、压低状态由本模块自己
// 提供并触发重算——事件驱动，没有轮询循环：
// - 页面可见性变化（visibilitychange）→ 重算；
// - 下载解码完成 → 重算（第一次可播从 0 淡入 1 秒）；
// - 压低事件（soundPlayer 对带「压低音乐」标记音效的通知）→ 记下最晚结束
//   时刻（多条重叠以最晚的为准）、立刻重算压下去，结束时刻到再重算恢复。
//
// 播放管理：目标音量 > 0 而没有源就起播（loop = true，loopStart/loopEnd 取
// 曲表数据，循环终点 0 表示播到缓冲末尾），从 0 淡入；目标 0 就淡出后停源
// （fadeSeconds 为 0 时立即停）——「页面切到后台音乐停」是真的停源，不只
// 压增益。同一目标重算时不打断正在进行的淡变。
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
 * 页面形态是大厅 / 对局时开始下载当前曲目（每会话每文件一次）。
 */
export function updateMusic(
  nextPage: RoomPageView | undefined,
  nextMusicEnabled: boolean,
): void {
  page = nextPage;
  musicEnabled = nextMusicEnabled;
  hookVisibility();
  currentFile =
    page !== undefined ? (MUSIC_CATALOG[page]?.file ?? undefined) : undefined;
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

/** 用当前曲表数据起一个循环源：成功返回 true */
function startSource(out: { context: AudioContext; gain: GainNode }): boolean {
  const track = page !== undefined ? MUSIC_CATALOG[page] : undefined;
  const buffer =
    currentFile !== undefined ? buffers.get(currentFile) : undefined;
  if (track === undefined || buffer === undefined) {
    return false;
  }
  const created = out.context.createBufferSource();
  created.buffer = buffer;
  created.loop = true;
  created.loopStart = track.loopStart;
  created.loopEnd = track.loopEnd > 0 ? track.loopEnd : buffer.duration;
  created.connect(out.gain);
  created.start(0, created.loopStart);
  source = created;
  stopScheduled = false;
  return true;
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

/** 把目标应用到源与增益线（目标与上次相同且状态一致时不打断淡变） */
function applyTarget(
  out: { context: AudioContext; gain: GainNode },
  target: MusicTarget,
  duck: MusicDuckState,
): void {
  const now = out.context.currentTime;
  const param = out.gain.gain;
  if (target.targetVolume > 0) {
    const steady =
      source !== undefined &&
      !stopScheduled &&
      target.targetVolume === appliedVolume &&
      target.fadeSeconds === appliedFade;
    if (steady) {
      return;
    }
    if (source !== undefined) {
      // 淡出途中目标又变回播放：旧源直接停掉，重新起一个
      clearSource();
    }
    if (!startSource(out)) {
      // 缓冲还没就绪等：什么都不记，下次重算再试
      return;
    }
    param.cancelScheduledValues(now);
    param.setValueAtTime(0, now);
    param.linearRampToValueAtTime(
      target.targetVolume,
      now + target.fadeSeconds,
    );
  } else {
    if (source === undefined) {
      rememberApplied(duck, target);
      return;
    }
    const fadingSame = stopScheduled && target.fadeSeconds === appliedFade;
    if (target.fadeSeconds === 0) {
      // 立即（后台）：直接停源
      param.cancelScheduledValues(now);
      scheduleStop(now);
    } else if (!fadingSame) {
      // 淡出后停源；已在同一时长的淡出中就不重排（避免拉长收尾）
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(0, now + target.fadeSeconds);
      scheduleStop(now + target.fadeSeconds + 0.05);
    } else {
      return;
    }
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
  const target = musicTarget({
    page,
    pageVisible: document.visibilityState === "visible",
    musicLoaded: currentFile !== undefined && buffers.has(currentFile),
    musicEnabled,
    duck: duckState(out),
  });
  applyTarget(out, target, duckState(out));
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
    sync();
  });
}

// 播放器每排一条带「压低音乐」标记的音效就通知本模块（模块加载时注册一次）
onMusicDuck(handleDuck);
