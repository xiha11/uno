// 音效表：#33 音效清单（A 对局事件 / B 提醒音效 / C 界面，共 28 项）的唯一
// 数据来源——编号、时刻、触发条件、用哪些文件、多长、是否压低音乐。
// 触发规则（什么时候产生哪条待播）不在这里，集中在 matchSounds.ts；
// 播放通路（怎么播）在 soundPlayer.ts。后面的票只往表里加条目，不改结构。
//
// 每条音效由若干「变体」组成（#39 起随机选），每个变体是若干「层」——
// 复合音（拍落 + 唰这类）就是多层按 offsetMs 叠加。本票每条只有一个变体、
// 一层，先把结构立好。

/** 音效标识：清单里一项一个，字面量联合（加条目时在这里扩） */
export type SoundId =
  | "cardDeal"
  | "cardPlayNumber"
  | "cardPlaySkip"
  | "cardPlayReverse"
  | "cardPlayDrawTwo"
  | "cardPlayWild"
  | "cardPlayDrawFour"
  | "cardPlayStackedTwo"
  | "cardPlayStackedFour"
  | "cardDraw"
  | "cardDrawEmpty"
  | "playerSkipped"
  | "handsSwapped"
  | "handsRotated"
  | "cardPlayRotate"
  | "uiClick"
  | "uiDenied";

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
  // 出牌复合音（#40，清单 #3–#8）：一个变体里的多层（拍落 + 点缀层按
  // offsetMs 叠加）表达「一张牌落地只算一个时刻」。拍落层复用已有的
  // card-place 文件，点缀层各自一个小文件。时长取最长变体里最晚一层的
  // 结尾（含层偏移）。出牌、摸牌都不压音乐。
  {
    id: "cardPlaySkip",
    number: 3,
    moment: "出跳过",
    trigger: "出牌事件（跳过牌）；同批跟在后面的被跳过事件并进这条，不另响",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/card-shove-1.mp3", offsetMs: 100 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/card-shove-2.mp3", offsetMs: 100 },
        ],
      },
    ],
    durationMs: 630,
    duckMusic: false,
  },
  {
    id: "cardPlayReverse",
    number: 4,
    moment: "出反转",
    trigger: "出牌事件（反转牌）；同批跟在后面的方向反转事件并进这条，不另响",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/phaser-up-1.mp3", offsetMs: 80 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/phaser-up-2.mp3", offsetMs: 80 },
        ],
      },
    ],
    durationMs: 630,
    duckMusic: false,
  },
  {
    id: "cardPlayDrawTwo",
    number: 5,
    moment: "出 +2",
    trigger: "出牌事件（+2）；同批跟在后面的罚摸按摸牌连响另排",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/chip-lay-1.mp3", offsetMs: 120 },
          { file: "/sounds/chip-lay-1.mp3", offsetMs: 200 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/chip-lay-2.mp3", offsetMs: 120 },
          { file: "/sounds/chip-lay-2.mp3", offsetMs: 205 },
        ],
      },
    ],
    durationMs: 630,
    duckMusic: false,
  },
  {
    id: "cardPlayWild",
    number: 6,
    moment: "出万能牌",
    trigger: "出牌事件（万能牌；选色事件不另响，#42 处理）",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/glass-1.mp3", offsetMs: 80 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/confirmation-1.mp3", offsetMs: 80 },
        ],
      },
    ],
    durationMs: 630,
    duckMusic: false,
  },
  {
    id: "cardPlayDrawFour",
    number: 7,
    moment: "出 +4",
    trigger: "出牌事件（+4）；同批跟在后面的罚摸按摸牌连响另排",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 120 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 200 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 280 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 360 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 120 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 205 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 290 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 375 },
        ],
      },
    ],
    durationMs: 730,
    duckMusic: false,
  },
  // 叠加（#40，清单 #8）拆成两条：叠加打出 +2 的底是「拍落 + 两下轻点」、
  // +4 的底是「拍落 + 沉重的四下」，叠加的 +4 才听得出是 +4；升半音由
  // matchSounds 按累计要摸张数算（12 半音封顶）。编号都是 8（试听页列两行），
  // 层文件各自复用 #5、#7 的，不新增文件。
  {
    id: "cardPlayStackedTwo",
    number: 8,
    moment: "出叠加（+2）",
    trigger:
      "出牌事件带 stacked 且牌种为 +2；音高按累计要摸张数升半音（matchSounds 计算，12 半音封顶）",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/chip-lay-1.mp3", offsetMs: 120 },
          { file: "/sounds/chip-lay-1.mp3", offsetMs: 200 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/chip-lay-2.mp3", offsetMs: 120 },
          { file: "/sounds/chip-lay-2.mp3", offsetMs: 205 },
        ],
      },
    ],
    durationMs: 630,
    duckMusic: false,
  },
  {
    id: "cardPlayStackedFour",
    number: 8,
    moment: "出叠加（+4）",
    trigger:
      "出牌事件带 stacked 且牌种为 +4；音高按累计要摸张数升半音（matchSounds 计算，12 半音封顶）",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 120 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 200 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 280 },
          { file: "/sounds/chip-heavy-1.mp3", offsetMs: 360 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 120 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 205 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 290 },
          { file: "/sounds/chip-heavy-2.mp3", offsetMs: 375 },
        ],
      },
    ],
    durationMs: 730,
    duckMusic: false,
  },
  // 0 轮换并入出 0 的复合音（#41，清单 #15）：拍落 + 绕一圈的「呼」，编号
  // 取 15（区分它的清单行是 0 轮换；试听页与单独到达那条各列一行）。
  // 声像沿出牌方向扫过——扫的起点与终点不在表里（数据不含方向），由
  // matchSounds 按事件的方向放到待播项上（panFrom/panTo）
  {
    id: "cardPlayRotate",
    number: 15,
    moment: "0 轮换（并入出 0）",
    trigger:
      "出牌事件（数字 0）与同批跟在后面的手牌轮换事件并成这一条，一张牌落地只出一条待播；声像沿出牌方向扫过（matchSounds 定扫向）",
    variants: [
      {
        layers: [
          { file: "/sounds/card-place-1.mp3", offsetMs: 0 },
          { file: "/sounds/rotate-whoosh-1.mp3", offsetMs: 100 },
        ],
      },
      {
        layers: [
          { file: "/sounds/card-place-2.mp3", offsetMs: 0 },
          { file: "/sounds/rotate-whoosh-2.mp3", offsetMs: 100 },
        ],
      },
    ],
    durationMs: 570,
    duckMusic: false,
  },
  // 摸牌（#41 补全，清单 #11）：从牌堆抽一张的沙，card-slide-1..4 各裁到
  // 有声音的那一段；罚摸连响的排程规则在 matchSounds（#40）
  {
    id: "cardDraw",
    number: 11,
    moment: "摸牌",
    trigger:
      "摸牌事件；罚摸跟在锚点复合音之后 150 毫秒起连响，每张一下、间隔 80 毫秒、封顶 8 下",
    variants: [
      { layers: [{ file: "/sounds/card-slide-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/card-slide-2.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/card-slide-3.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/card-slide-4.mp3", offsetMs: 0 }] },
    ],
    durationMs: 260,
    duckMusic: false,
  },
  {
    id: "cardDrawEmpty",
    number: 12,
    moment: "摸牌堆空",
    trigger: "无牌可摸事件（两堆都空，回合结束）；一声干瘪的嗒，没有抽牌声",
    variants: [
      { layers: [{ file: "/sounds/draw-empty-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/draw-empty-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 240,
    duckMusic: false,
  },
  // 被跳过（#41，清单 #13）：单独到达才响——同批跟在出牌锚点后面的并入
  // 锚点复合音（cardPlaySkip 的唰层）不另响；被跳过的是我时更响，由
  // matchSounds 按视角给定（「噗」与「闷响」各一层叠成）
  {
    id: "playerSkipped",
    number: 13,
    moment: "被跳过（单独到达）",
    trigger:
      "被跳过事件且同批没有出牌事件：接受摸牌后失去回合、质疑失败、跳牌房规下效果在响应窗口关闭时结算；被跳过的是我时更响（matchSounds）",
    variants: [
      {
        layers: [
          { file: "/sounds/skip-puff-1.mp3", offsetMs: 0 },
          { file: "/sounds/skip-thud-1.mp3", offsetMs: 80 },
        ],
      },
      {
        layers: [
          { file: "/sounds/skip-puff-2.mp3", offsetMs: 0 },
          { file: "/sounds/skip-thud-2.mp3", offsetMs: 80 },
        ],
      },
    ],
    durationMs: 420,
    duckMusic: false,
  },
  {
    id: "handsSwapped",
    number: 14,
    moment: "7 换牌",
    trigger:
      "换牌事件（打出 7 并选定对象后，与出牌不在同一批、延迟 0）；我是对调的其中一方时更响（matchSounds）",
    variants: [
      {
        layers: [
          { file: "/sounds/swap-down-1.mp3", offsetMs: 0 },
          { file: "/sounds/swap-up-1.mp3", offsetMs: 90 },
        ],
      },
      {
        layers: [
          { file: "/sounds/swap-down-2.mp3", offsetMs: 0 },
          { file: "/sounds/swap-up-2.mp3", offsetMs: 90 },
        ],
      },
    ],
    durationMs: 380,
    duckMusic: false,
  },
  {
    id: "handsRotated",
    number: 15,
    moment: "0 轮换（单独到达）",
    trigger:
      "手牌轮换事件单独到达（跳牌房规下效果在响应窗口关闭时才结算，延迟 0）；声像沿出牌方向扫过（matchSounds 定扫向）",
    variants: [
      { layers: [{ file: "/sounds/rotate-whoosh-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/rotate-whoosh-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 470,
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
