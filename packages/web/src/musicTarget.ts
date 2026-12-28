import type { RoomPageView } from "./roomPageView";

// 「页面状态 → 音乐目标」纯函数（规格 #33 背景音乐一节）：全部音量规则唯一
// 的落点，组件与播放器都不自己决定音量。输入页面状态的一个快照，输出目标
// 音量与淡变时长；怎么把目标应用到增益线上（起点值、调度）在 musicPlayer。
// 纯函数——所有输入显式传一个对象参数，不读 store、不碰 DOM，也不修改入参。
//
// 压低状态是三态而不是「是否在进行」的布尔：同一个目标音量 1 既可能是普通
// 淡入（1 秒）也可能是压低结束的恢复（500 毫秒），布尔区分不开这两者；
// 「进行中 / 刚结束」由 musicPlayer 按压低音效的结束时刻推导后传入。

/** 压低状态：无、压低中（目标约 0.6）、压低结束后的恢复（回 1） */
export type MusicDuckState = "none" | "ducking" | "recovering";

/** 压低时的目标音量：约 60%（−4.4dB） */
export const DUCK_TARGET_VOLUME = 0.6;

/** 压下去的时长（秒） */
export const DUCK_FADE_SECONDS = 0.06;

/** 压低结束后恢复到 1 的时长（秒） */
export const DUCK_RECOVER_SECONDS = 0.5;

/** 进场景 / 淡出的常规时长（秒）：第一次可播、结算、开关切换都用它 */
export const SCENE_FADE_SECONDS = 1;

export interface MusicTargetInput {
  /** 页面形态（roomPageView 的三态）；还没有房间（不在房间页）时是 undefined */
  page: RoomPageView | undefined;
  /** 页面是否可见（前台 / 后台） */
  pageVisible: boolean;
  /** 本场景的音乐是否已下载并解码完成 */
  musicLoaded: boolean;
  /** 音乐开关 */
  musicEnabled: boolean;
  /** 压低状态 */
  duck: MusicDuckState;
}

/** 音乐目标：增益线要淡变到的音量（0–1）与淡变时长（秒） */
export interface MusicTarget {
  targetVolume: number;
  fadeSeconds: number;
}

/**
 * 页面状态 → 音乐目标。优先级从上到下：后台（停，立即）压过一切；结算与
 * 未加载、开关关都是淡出；其余情况下大厅 / 对局目标 1；压低把 1 改成约
 * 0.6，压低结束按 500 毫秒恢复。
 */
export function musicTarget(input: MusicTargetInput): MusicTarget {
  if (!input.pageVisible) {
    return { targetVolume: 0, fadeSeconds: 0 };
  }
  if (
    input.page === undefined ||
    input.page === "result" ||
    !input.musicLoaded ||
    !input.musicEnabled
  ) {
    return { targetVolume: 0, fadeSeconds: SCENE_FADE_SECONDS };
  }
  if (input.duck === "ducking") {
    return { targetVolume: DUCK_TARGET_VOLUME, fadeSeconds: DUCK_FADE_SECONDS };
  }
  if (input.duck === "recovering") {
    return { targetVolume: 1, fadeSeconds: DUCK_RECOVER_SECONDS };
  }
  return { targetVolume: 1, fadeSeconds: SCENE_FADE_SECONDS };
}
