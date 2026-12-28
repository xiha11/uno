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
  | "cardPlayJump"
  | "cardDraw"
  | "cardDrawEmpty"
  | "playerSkipped"
  | "handsSwapped"
  | "handsRotated"
  | "cardPlayRotate"
  | "colorChosen"
  | "challengeStarted"
  | "challengeSuccess"
  | "challengeFailed"
  | "unoCalled"
  | "unoCaught"
  | "unoCatchFailed"
  | "matchWon"
  | "matchLost"
  | "promptMyTurn"
  | "promptDrawTargeted"
  | "promptCallUno"
  | "promptCatchUno"
  | "promptJumpIn"
  | "turnTick"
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
  // 跳牌（#44，清单 #9）：更快更脆的「啪」，单层两个变体（card-shove 短段
  // 提速升调），时长比普通拍落（630ms）短。同一批里跟着的效果事件照 #40 的
  // 合成规则并进这条（matchSounds 里它取代锚点的牌种复合音；音高仍按叠加
  // 规则走）。不压音乐。
  {
    id: "cardPlayJump",
    number: 9,
    moment: "跳牌",
    trigger:
      "出牌事件带跳牌标记（jumpedIn）；不再按牌种选 #2–#7 的复合音，同批跟着的效果事件并进这条",
    variants: [
      { layers: [{ file: "/sounds/card-jump-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/card-jump-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 380,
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
  // 摸牌（#41 补全，清单 #11）：从摸牌堆摸一张的沙，card-slide-1..4 各裁到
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
    trigger: "无牌可摸事件（两堆都空，回合结束）；一声干瘪的嗒，没有摸牌声",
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
  // 指定颜色、质疑、报抓 UNO 与胜负（#42，清单 #10、#16–#20）：全部压低
  // 音乐（规格「压低」名单里的质疑、报 UNO、抓 UNO 与胜负旋律，指定颜色
  // 按本票约定一并压低）。指定颜色四种颜色固定四个音——同一组文件、音高
  // 由 matchSounds 按颜色给（红 0、黄 2、绿 4、蓝 6，间隔远大于 ±4% 抖动）。
  // 质疑一个事件同时带发起与结果，做成复合音：咚是第一层，成败各补一层
  // （明亮 / 低沉）；发起那条「咚」单独成条目供试听路由列行，对局里不单独
  // 播，三条目编号都是 16。质疑（不论成败）与抓 UNO 成功是罚摸连响的锚点
  // （#42 的锚点扩展，规则在 matchSounds）。时长取转码后 MP3 的实际时长（含
  // 编码预填充），复合音含层偏移取最晚一层的结尾。
  {
    id: "colorChosen",
    number: 10,
    moment: "指定颜色",
    trigger:
      "指定颜色事件（万能牌 / +4 选定颜色后）：一声叮咚，四种颜色固定四个音（红 0、黄 2、绿 4、蓝 6 半音，红最低蓝最高）；对手指定时同样响",
    variants: [
      { layers: [{ file: "/sounds/color-chime-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/color-chime-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 500,
    // 不压低：规格的压低名单是「胜负旋律、发牌声、质疑、报 UNO、抓 UNO
    // （成功与失败）、五类提醒音效」，指定颜色不在其中
    duckMusic: false,
  },
  {
    id: "challengeStarted",
    number: 16,
    moment: "质疑（发起）",
    trigger:
      "质疑事件的发起「咚」（对局里不单独播——成败复合音的第一层就是它；此条目供试听路由列行）",
    variants: [
      { layers: [{ file: "/sounds/challenge-dong.mp3", offsetMs: 0 }] },
    ],
    durationMs: 180,
    duckMusic: true,
  },
  {
    id: "challengeSuccess",
    number: 16,
    moment: "质疑（成功）",
    trigger:
      "质疑事件且 success 为真：咚 + 明亮一层；同批的 wild_draw_four_returned 不另响",
    variants: [
      {
        layers: [
          { file: "/sounds/challenge-dong.mp3", offsetMs: 0 },
          { file: "/sounds/challenge-bright.mp3", offsetMs: 100 },
        ],
      },
    ],
    durationMs: 410,
    duckMusic: true,
  },
  {
    id: "challengeFailed",
    number: 16,
    moment: "质疑（失败）",
    trigger:
      "质疑事件且 success 为假：咚 + 低沉一层；质疑失败是罚摸连响的锚点，同批跟在后面的摸牌在 150 毫秒后起连响",
    variants: [
      {
        layers: [
          { file: "/sounds/challenge-dong.mp3", offsetMs: 0 },
          { file: "/sounds/challenge-low.mp3", offsetMs: 100 },
        ],
      },
    ],
    durationMs: 440,
    duckMusic: true,
  },
  {
    id: "unoCalled",
    number: 17,
    moment: "报 UNO",
    trigger: "报 UNO 事件（打出者在响应窗口内报了）：两声上扬",
    variants: [
      { layers: [{ file: "/sounds/uno-call-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/uno-call-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 500,
    duckMusic: true,
  },
  {
    id: "unoCaught",
    number: 18,
    moment: "抓 UNO 成功",
    trigger:
      "抓 UNO 事件（playerId 是被罚的人、byPlayerId 是抓的人）：蜂鸣；被罚的是我时由规则升调 +7 半音变刺耳（同一组文件）；同批跟在后面的罚摸两张在 150 毫秒后起连响（锚点）",
    variants: [
      { layers: [{ file: "/sounds/uno-caught-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/uno-caught-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 310,
    duckMusic: true,
  },
  {
    id: "unoCatchFailed",
    number: 19,
    moment: "抓 UNO 失败",
    trigger:
      "抓 UNO 失败事件（byPlayerId 是抓错的人）：扑空的滑音；抓错的是我时更响（matchSounds）",
    variants: [
      { layers: [{ file: "/sounds/uno-miss-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/uno-miss-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 390,
    duckMusic: true,
  },
  {
    id: "matchWon",
    number: 20,
    moment: "对局结束（我赢）",
    trigger:
      "胜负事件且 winnerId 是我：短胜利旋律；延迟 = 这批事件音最晚结束时刻 + 300 毫秒（最后那张牌的声音之后）",
    variants: [{ layers: [{ file: "/sounds/match-won.mp3", offsetMs: 0 }] }],
    durationMs: 1380,
    duckMusic: true,
  },
  {
    id: "matchLost",
    number: 20,
    moment: "对局结束（我输）",
    trigger:
      "胜负事件且 winnerId 不是我：低回的收尾；延迟同上，结算页此后不再有事件音",
    variants: [{ layers: [{ file: "/sounds/match-lost.mp3", offsetMs: 0 }] }],
    durationMs: 1120,
    duckMusic: true,
  },
  // 提醒音效（#43，清单 B 表 21–26）：只对「轮到我做有时限的决定」响，
  // 判定在 matchSounds.ts 的 reminderSounds（比较前后两份视图，没有对应
  // 事件）；触发规则、多条提醒的排序与「等事件音播完」都落在那。全部
  // 压低音乐（规格：五类提醒音效在压低名单里，滴答与它们同类）。时长
  // 取转码后 MP3 的实际时长（含编码预填充），变体取较长者。
  {
    id: "promptMyTurn",
    number: 21,
    moment: "轮到我出牌",
    trigger:
      "当前玩家从别人变成我（开局第一手在发牌声之后响；提醒音只在已连接时响）",
    variants: [
      { layers: [{ file: "/sounds/prompt-my-turn-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/prompt-my-turn-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 470,
    duckMusic: true,
  },
  {
    id: "promptDrawTargeted",
    number: 22,
    moment: "+2/+4 指到我",
    trigger: "出现等待摸牌回应且轮到我回应（质疑、叠加或接受摸牌）",
    variants: [
      { layers: [{ file: "/sounds/prompt-targeted-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/prompt-targeted-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 390,
    duckMusic: true,
  },
  {
    id: "promptCallUno",
    number: 23,
    moment: "该报 UNO",
    trigger: "报 UNO 按钮出现（沿用 callUnoControl 的结论）",
    variants: [
      { layers: [{ file: "/sounds/prompt-call-uno-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/prompt-call-uno-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 630,
    duckMusic: true,
  },
  {
    id: "promptCatchUno",
    number: 24,
    moment: "可以抓 UNO",
    trigger: "抓 UNO 按钮出现（沿用 catchUnoControl 的结论）",
    variants: [
      { layers: [{ file: "/sounds/prompt-catch-uno-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/prompt-catch-uno-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 260,
    duckMusic: true,
  },
  {
    id: "promptJumpIn",
    number: 25,
    moment: "可以跳牌",
    trigger:
      "「可以跳牌」提示出现（响应窗口可跳且我能跳；沿用 responseWindowHint 的结论）",
    variants: [
      { layers: [{ file: "/sounds/prompt-jump-in-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/prompt-jump-in-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 390,
    duckMusic: true,
  },
  {
    id: "turnTick",
    number: 26,
    moment: "回合计时将尽",
    trigger:
      "轮到我出牌且剩余秒数（与界面变橙同一界）每减 1 滴一下，11 秒不滴；最后 3 秒由规则升调 +5 半音变尖（同一组文件）",
    variants: [
      { layers: [{ file: "/sounds/prompt-tick-1.mp3", offsetMs: 0 }] },
      { layers: [{ file: "/sounds/prompt-tick-2.mp3", offsetMs: 0 }] },
    ],
    durationMs: 80,
    duckMusic: true,
  },
  // 界面音（#45，清单 C 表）：由界面动作直接触发（playUiSound），不经过
  // 「对局状态 → 待播音效列表」——它们不是对局事件；进表只为试听路由
  // （#38）列得出。时长取转码后 MP3 的实际时长（含 25ms 编码预填充）。
  // 只有 1 个变体（规格其余各 2 个）：文件数预算已顶满 60 个（音效合计
  // 300KB），不再为界面音加变体；发牌、胜负、质疑成败同理只有 1 个变体。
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
