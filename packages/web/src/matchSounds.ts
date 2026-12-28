import type {
  MatchEvent,
  PlayDirection,
  RoomLinkState,
} from "@uno/client-core";
import { incomingEvents } from "./matchAnimations";
import { soundById, type SoundId } from "./soundCatalog";
import {
  seatSlotIndexForPlayer,
  tableLayout,
  type TableSeatSide,
} from "./tableLayout";

// 「对局状态 → 待播音效列表」（规格 #33 触发一节）：全部规则的唯一落点，
// 组件与 hook 都不自己决定播什么。纯函数——所有输入显式传一个对象参数，
// 不读 store、不碰 DOM，也不修改入参。
//
// 输出按播放顺序排列。同一批事件的合成规则（出牌是锚点、摸牌并响、胜负
// 延迟等）随对应票在这里落地：含开局事件的一批只响发牌声（清单 #1 的
// 触发，首张的效果事件并入发牌声）；数字牌出牌在牌滑到弃牌堆落定那一刻
// 响拍落（清单 #2）。事件音分「事件批次」与「提醒音」两块：提醒音没有
// 对应事件、靠比较前后两份视图判定，#43 整块加进来。

/**
 * 出牌音的落定延迟：新顶牌滑入弃牌堆的动画 0.4 秒（CenterTable.module.css
 * .playedCardFrom_* 的 played-in 动画时长），声音取同一来源、在落定那一刻响。
 * 清单写「约晚 0.3 秒」是估算，以动画实际时长为准。
 */
export const PLAYED_LAND_DELAY_MS = 400;

/** 音高抖动幅度：规格的 ±4% 频率比换算成半音数 12·log2(1.04) ≈ 0.679 */
export const PITCH_JITTER_SEMITONES = 0.679;
/** 音量抖动幅度（dB，规格 ±1.5dB） */
export const VOLUME_JITTER_DB = 1.5;
/** 我的基准音量（比中性响一点；对手 −1.5，两者相差 3dB） */
export const ME_VOLUME_DB = 1.5;
/** 对手基准音量（比中性轻一点；闷不闷由播放器按视角低通，不在这） */
export const OPPONENT_VOLUME_DB = -1.5;
/** 座位落在左边的声像（规格 −0.6） */
export const SEAT_PAN_LEFT = -0.6;
/** 座位落在右边的声像（规格 +0.6；上边与我居中 0） */
export const SEAT_PAN_RIGHT = 0.6;

/** 一条待播音效（输出项） */
export interface PendingSound {
  /** 音效标识（音效表 soundCatalog.ts 的条目） */
  id: SoundId;
  /** 距调用时刻的延迟（毫秒） */
  delayMs: number;
  /** 变体下标（音效表 variants 数组内；#39 起随机选） */
  variantIndex: number;
  /** 音高偏移（半音数，0 为不变；#39 起随机抖动 ±4%） */
  pitchSemitones: number;
  /** 声像：−1 左 … 0 居中 … +1 右（#39 起按座位边产生） */
  pan: number;
  /** 音量偏移（dB；#39 起含视角基准与随机抖动 ±1.5dB） */
  volumeDb: number;
  /** 出牌者是不是我（播放器据此决定要不要低通；开局发牌按「我」处理） */
  fromMe: boolean;
  /** 响起时是否压低背景音乐（#46 消费） */
  duckMusic: boolean;
}

/** 对局座位与出牌方向：声像换算的输入（match 视图的 players 与 direction） */
export interface MatchSeats {
  /** 全部座位（含我，按出牌顺序；只需 playerId，MatchSeat 可直接赋值） */
  players: ReadonlyArray<{ playerId: string }>;
  /** 当前出牌方向（座位落槽顺序随方向镜像） */
  direction: PlayDirection;
}

/** 纯函数入参（对象类型，后面的票往里加字段：前后两份视图、
 * 回合计时剩余毫秒等） */
export interface MatchSoundsInput {
  /** 已处理的对局事件列表（累积；初值等于挂载时的列表，重连、重挂载不重播） */
  processedEvents: ReadonlyArray<MatchEvent>;
  /** 最新的对局事件列表（累积） */
  latestEvents: ReadonlyArray<MatchEvent>;
  /** 房间链路连接状态：提醒音只在已连接时响（事件音不受它限制） */
  linkState: RoomLinkState;
  /** 音效开关（#45）：关闭时输出为空（播放器侧另有门闸与停音） */
  sfxEnabled: boolean;
  /** 我的玩家 id：判断出牌者是我还是对手（#39 起产生视角与声像） */
  meId: string;
  /** 对局座位与出牌方向（#39 起算声像）；对局数据尚未到达时 undefined，
   *  此时对手的出牌声照响、按居中处理 */
  matchSeats?: MatchSeats | undefined;
  /** 随机源：变体选择与音高/音量抖动（hook 传 Math.random，测试注入固定序列） */
  random: () => number;
}

/**
 * 对局状态 → 待播音效列表，按播放顺序排列；没有该响的输出空数组。
 * 「刚到的事件」复用 matchAnimations.incomingEvents（按最长公共前缀找
 * 分叉点），与动画的判定一致。音效开关关闭时输出为空。
 */
export function matchSounds(input: MatchSoundsInput): PendingSound[] {
  if (!input.sfxEnabled) {
    return [];
  }
  const incoming = incomingEvents(input.processedEvents, input.latestEvents);
  return [
    ...eventBatchSounds(incoming, input.meId, input.matchSeats, input.random),
    ...reminderSounds(),
  ];
}

/** 座位落边 → 声像：左 −0.6、右 +0.6、上边与我居中（规格丰富度一节） */
const SEAT_SIDE_PAN: Record<TableSeatSide, number> = {
  left: SEAT_PAN_LEFT,
  top: 0,
  right: SEAT_PAN_RIGHT,
};

/**
 * 出牌者 → 声像：座位落边用牌桌布局的纯算术换算（seatSlotIndexForPlayer →
 * seatSlots 的 side），用 0×0 空壳帧——落边只跟对手数与方向有关，不依赖量框
 * （照 MatchTable 的 DEGENERATE_FRAME 写法）。对局数据未到、出牌者不在座位
 * 表时居中 0；我自己出的牌也居中。
 */
function seatPanFor(
  matchSeats: MatchSeats | undefined,
  meId: string,
  playerId: string,
): number {
  if (matchSeats === undefined) {
    return 0;
  }
  const players = matchSeats.players;
  const seatIndex = players.findIndex((seat) => seat.playerId === playerId);
  if (seatIndex < 0) {
    return 0;
  }
  const meIndexRaw = players.findIndex((seat) => seat.playerId === meId);
  const meIndex = meIndexRaw < 0 ? 0 : meIndexRaw;
  if (seatIndex === meIndex) {
    return 0;
  }
  const layout = tableLayout(
    { width: 0, height: 0 },
    players.length - 1,
    matchSeats.direction,
  );
  const slot =
    layout.seatSlots[
      seatSlotIndexForPlayer(players.length, meIndex, seatIndex)
    ];
  return slot === undefined ? 0 : SEAT_SIDE_PAN[slot.side];
}

/** 事件音：一批刚到的事件 → 待播列表（按事件顺序）；变体与抖动在这统一过 */
function eventBatchSounds(
  batch: ReadonlyArray<MatchEvent>,
  meId: string,
  matchSeats: MatchSeats | undefined,
  random: () => number,
): PendingSound[] {
  if (batch.length === 0) {
    return [];
  }
  // 含开局事件的那一批只响发牌声，首张的效果事件不另响；发牌不是谁的
  // 动作，视角按「我」处理（不低通、音量取我的基准）
  if (batch.some((event) => event.type === "match_started")) {
    return [applyRichness(pendingSound("cardDeal", 0, true, 0), random)];
  }
  const sounds: PendingSound[] = [];
  for (const event of batch) {
    // 数字牌落地一声拍落；其余牌种的出牌音（清单 #3–#9）由对应票加
    if (event.type === "played" && event.card.kind === "number") {
      const fromMe = event.playerId === meId;
      const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.playerId);
      sounds.push(
        applyRichness(
          pendingSound("cardPlayNumber", PLAYED_LAND_DELAY_MS, fromMe, pan),
          random,
        ),
      );
    }
  }
  return sounds;
}

/** 提醒音：没有对应事件，靠比较前后视图判定（#43 整块实现，那时再传入参）；本票为空 */
function reminderSounds(): PendingSound[] {
  return [];
}

/**
 * 给一条基准待播项加上丰富度（#39）：随机选变体下标、随机微调音高（±4%）
 * 与音量（±1.5dB）。每条待播固定消耗 3 次随机数（变体、音高、音量），
 * 同一段随机序列输出确定。事件规则与试听页共用。
 */
export function applyRichness(
  sound: PendingSound,
  random: () => number,
): PendingSound {
  const entry = soundById(sound.id);
  const variantIndex = Math.floor(random() * entry.variants.length);
  const pitchJitter = (random() * 2 - 1) * PITCH_JITTER_SEMITONES;
  const volumeJitter = (random() * 2 - 1) * VOLUME_JITTER_DB;
  return {
    ...sound,
    variantIndex,
    pitchSemitones: sound.pitchSemitones + pitchJitter,
    volumeDb: sound.volumeDb + volumeJitter,
  };
}

/** 待播项基准：延迟、声像、视角由规则给定；变体、音高、音量交给 applyRichness 抖 */
function pendingSound(
  id: SoundId,
  delayMs: number,
  fromMe: boolean,
  pan: number,
): PendingSound {
  const entry = soundById(id);
  return {
    id,
    delayMs,
    variantIndex: 0,
    pitchSemitones: 0,
    pan,
    volumeDb: fromMe ? ME_VOLUME_DB : OPPONENT_VOLUME_DB,
    fromMe,
    duckMusic: entry.duckMusic,
  };
}
