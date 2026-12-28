import type { RoomPageView } from "./roomPageView";

// 曲表（规格 #33 背景音乐一节）：按场景配置的纯数据——大厅、对局、结算各
// 一个槽位，现在大厅和对局填同一首，结算为空。以后分场景换曲只改这里的数据，
// 不动逻辑。循环点是数据（秒，AudioBuffer 内的偏移），不写死在播放逻辑里；
// 在试听路由（#/sounds，开发模式）里剪好循环点后把数值抄回这里。
//
// 文件与来源见 packages/web/public/sounds/CREDITS.md；候选（不进仓库）见
// musicCandidates.ts，只被试听路由引用。

/** 一首背景音乐的数据 */
export interface MusicTrack {
  /** 音频文件路径（public 目录下，/sounds/ 开头） */
  file: string;
  /** 曲名（来源见 CREDITS.md） */
  title: string;
  /** 循环起点（秒，AudioBuffer 内）；0 = 自动（解码后实测第一个非静音采样） */
  loopStart: number;
  /** 循环终点（秒，AudioBuffer 内）；0 = 自动（实测最后一个非静音采样之后） */
  loopEnd: number;
}

// two-left-socks.mp3：源曲 3 分 20 秒的 bossa nova 循环，取开头 52 秒、
// 尾部 4 秒与源曲结尾 4 秒做等功率交叉淡化后无缝循环（转码与截取参数见
// CREDITS.md）。循环点 0 / 0 = 自动：播放器解码后实测首尾非静音区间
// （nonSilentRange），不把 MP3 首尾的编码静音圈进循环；表值非 0 时覆盖
// 自动值（试听路由里剪好循环点后把秒数抄回这里）。
const LOBBY_TRACK: MusicTrack = {
  file: "/sounds/music/two-left-socks.mp3",
  title: "Two Left Socks",
  loopStart: 0,
  loopEnd: 0,
};

/** 场景 → 曲目；结算安静（undefined） */
export const MUSIC_CATALOG: Record<RoomPageView, MusicTrack | undefined> = {
  lobby: LOBBY_TRACK,
  match: LOBBY_TRACK,
  result: undefined,
};
