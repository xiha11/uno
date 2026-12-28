// 音效表：#33 音效清单（A 对局事件 / B 提醒音效 / C 界面，共 28 项）的唯一
// 数据来源——编号、时刻、触发条件、用哪些文件、多长、是否压低音乐。
// 触发规则（什么时候产生哪条待播）不在这里，集中在 matchSounds.ts；
// 播放通路（怎么播）在 soundPlayer.ts。后面的票只往表里加条目，不改结构。
//
// 每条音效由若干「变体」组成（#39 起随机选），每个变体是若干「层」——
// 复合音（拍落 + 唰这类）就是多层按 offsetMs 叠加。本票每条只有一个变体、
// 一层，先把结构立好。

/** 音效标识：清单里一项一个，字面量联合（加条目时在这里扩） */
export type SoundId = "cardDeal" | "cardPlayNumber" | "uiClick" | "uiDenied";

/** 变体里的一层：一个音频文件，相对整条音效开头的起点偏移 */
export interface SoundLayer {
  /** 音频文件路径（/sounds/ 目录下） */
  file: string;
  /** 这一层的起点偏移（毫秒） */
  offsetMs: number;
}

/** 变体：一次播放响起的层集合 */
export interface SoundVariant {
  layers: SoundLayer[];
}

/** 音效清单条目（对应 #33 清单的一行） */
export interface SoundEntry {
  id: SoundId;
  /** 清单编号（#33 的 1–28） */
  number: number;
  /** 时刻（清单「时刻」列） */
  moment: string;
  /** 触发条件（清单原文；触发判定落在 matchSounds.ts，这里只是说明） */
  trigger: string;
  /** 变体数组（#39 起每条多个，随机选；现在每条一个） */
  variants: SoundVariant[];
  /** 整条音效的时长（含层偏移）；排程用：提醒音要等事件音播完、胜负延迟都靠它 */
  durationMs: number;
  /** 响起时是否压低背景音乐（压低参数与音乐增益线在 #46） */
  duckMusic: boolean;
}

// 时长来源：发牌声 1200ms 对齐发牌动画总时长（useMatchAnimations.ts 的
// DEAL_ANIMATION_MS，清单写「约 1.2 秒」）；拍落声四变体是 card-place-1..4
// 裁掉开头静音后的实际时长（0.26/0.37/0.42/0.63 秒），取最长者 630ms。
export const SOUND_CATALOG: ReadonlyArray<SoundEntry> = [
  {
    id: "cardDeal",
    number: 1,
    moment: "开局发牌",
    trigger: "开局事件",
    variants: [{ layers: [{ file: "/sounds/card-deal.mp3", offsetMs: 0 }] }],
    durationMs: 1200,
    duckMusic: true,
  },
  {
    id: "cardPlayNumber",
    number: 2,
    moment: "出数字牌",
    trigger: "出牌事件（数字牌）",
    variants: [
      { layers: [{ file: "/sounds/card-place-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/card-place-2.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/card-place-3.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/card-place-4.mp3", offsetMs: 0 }] },
    ],
    durationMs: 630,
    duckMusic: false,
  },
  // 界面音（#45，清单 C 表）：由界面动作直接触发（playUiSound），不经过
  // 「对局状态 → 待播音效列表」——它们不是对局事件；进表只为试听路由
  // （#38）列得出。时长取转码后 MP3 的实际时长（含 25ms 编码预填充）。
  {
    id: "uiClick",
    number: 27,
    moment: "按钮按下",
    trigger:
      "报 UNO、质疑、保留、换牌对象、再来一局、两个开关（点击时立刻响；选色按钮不响）",
    variants: [{ layers: [{ file: "/sounds/ui-click.mp3", offsetMs: 0 }] }],
    durationMs: 160,
    duckMusic: false,
  },
  {
    id: "uiDenied",
    number: 28,
    moment: "点了不能出的牌",
    trigger: "牌桌上的本机提示出现（不发消息给服务器；出牌仍一律等服务器事件）",
    variants: [{ layers: [{ file: "/sounds/ui-denied.mp3", offsetMs: 0 }] }],
    durationMs: 550,
    duckMusic: false,
  },
];

/** 按标识取条目（表与 SoundId 同文件维护，必有对应项） */
export function soundById(id: SoundId): SoundEntry {
  return SOUND_INDEX[id];
}

const SOUND_INDEX: Readonly<Record<SoundId, SoundEntry>> = Object.fromEntries(
  SOUND_CATALOG.map((entry) => [entry.id, entry]),
) as Readonly<Record<SoundId, SoundEntry>>;
