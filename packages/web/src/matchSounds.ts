import type { MatchEvent, RoomLinkState } from "@uno/client-core";
import { incomingEvents } from "./matchAnimations";
import { soundById, type SoundId } from "./soundCatalog";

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

/** 一条待播音效（输出项） */
export interface PendingSound {
  /** 音效标识（音效表 soundCatalog.ts 的条目） */
  id: SoundId;
  /** 距调用时刻的延迟（毫秒） */
  delayMs: number;
  /** 音高偏移（半音数，0 为不变；#39 起产生） */
  pitchSemitones: number;
  /** 声像：−1 左 … 0 居中 … +1 右（#39 起按座位边产生） */
  pan: number;
  /** 音量偏移（dB，0 为不变；#39 起产生） */
  volumeDb: number;
  /** 响起时是否压低背景音乐（#46 消费） */
  duckMusic: boolean;
}

/** 纯函数入参（对象类型，后面的票往里加字段：我的玩家 id、前后两份视图、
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
  return [...eventBatchSounds(incoming), ...reminderSounds()];
}

/** 事件音：一批刚到的事件 → 待播列表（按事件顺序） */
function eventBatchSounds(batch: ReadonlyArray<MatchEvent>): PendingSound[] {
  if (batch.length === 0) {
    return [];
  }
  // 含开局事件的那一批只响发牌声，首张的效果事件不另响
  if (batch.some((event) => event.type === "match_started")) {
    return [pendingSound("cardDeal", 0)];
  }
  const sounds: PendingSound[] = [];
  for (const event of batch) {
    // 数字牌落地一声拍落；其余牌种的出牌音（清单 #3–#9）由对应票加
    if (event.type === "played" && event.card.kind === "number") {
      sounds.push(pendingSound("cardPlayNumber", PLAYED_LAND_DELAY_MS));
    }
  }
  return sounds;
}

/** 提醒音：没有对应事件，靠比较前后视图判定（#43 整块实现，那时再传入参）；本票为空 */
function reminderSounds(): PendingSound[] {
  return [];
}

/** 待播项：音高、声像、音量本票一律不变（#39 起产生），压低标记取自音效表 */
function pendingSound(id: SoundId, delayMs: number): PendingSound {
  const entry = soundById(id);
  return {
    id,
    delayMs,
    pitchSemitones: 0,
    pan: 0,
    volumeDb: 0,
    duckMusic: entry.duckMusic,
  };
}
