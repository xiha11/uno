// 候选曲清单（issue #46）：从 OpenGameArt 挑的 CC0 候选，供维护者在试听
// 路由（#/sounds，开发模式）试听、选曲、剪循环点。文件不进仓库（目录
// packages/web/public/sounds/candidates/ 在 .gitignore 里），维护者本机没
// 下载时试听页显示「未下载」并给下载命令（见 CREDITS.md）。曲表里已选定的
// 一首（musicCatalog.ts）不在此列，试听页单独列出。
//
// 本文件只被 SoundsPage 引用（试听路由只在开发模式挂载、动态 import），
// 线上构建不含这些文案。

export interface MusicCandidate {
  /** 文件路径（public 目录下，/sounds/candidates/ 开头） */
  file: string;
  /** 曲名（OpenGameArt 页面标题） */
  title: string;
  /** 作者 */
  author: string;
  /** 曲目页（出处与许可证证据） */
  pageUrl: string;
  /** 转码后实测时长（秒） */
  durationSeconds: number;
  /** 处理说明（截取与循环段做法） */
  note: string;
}

/** 来源全部为 CC0（creativecommons.org/publicdomain/zero/1.0） */
export const MUSIC_CANDIDATES: ReadonlyArray<MusicCandidate> = [
  {
    file: "/sounds/candidates/8bit-bossa.mp3",
    title: "Bossa Nova（8bit Bossa）",
    author: "494949",
    pageUrl: "https://opengameart.org/content/bossa-nova",
    durationSeconds: 59.64,
    note: "整段保留，未截取",
  },
  {
    file: "/sounds/candidates/cozy-puzzle-in-game-1.mp3",
    title: "Cozy Puzzle In-Game 1",
    author: "mintodog",
    pageUrl: "https://opengameart.org/content/cozy-puzzle-in-game-1",
    durationSeconds: 56.35,
    note: "取开头 52 秒，尾部 3.5 秒与源曲结尾交叉淡化",
  },
  {
    file: "/sounds/candidates/mocha-frapp.mp3",
    title: "Mocha Frapp",
    author: "Umplix",
    pageUrl: "https://opengameart.org/content/mocha-frapp",
    durationSeconds: 56.03,
    note: "取开头 52 秒（源曲 125.8 秒后是静音尾），尾部 4 秒与源曲结尾交叉淡化",
  },
  {
    file: "/sounds/candidates/calm-loop.mp3",
    title: "Calm Loop",
    author: "wipics",
    pageUrl: "https://opengameart.org/content/calm-loop",
    durationSeconds: 19.41,
    note: "整段保留，未截取；偏短",
  },
];
