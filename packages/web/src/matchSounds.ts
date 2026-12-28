import type { MatchEvent, MatchView, RoomLinkState } from "@uno/client-core";
import { incomingEvents } from "./matchAnimations";
import { eventBatchSounds } from "./matchSounds.eventSounds";
import { promptSounds } from "./matchSounds.prompts";
import type { PendingSound } from "./pendingSound";

// 「对局状态 → 待播音效列表」（规格 #33 触发一节）：全部规则的唯一入口，
// 组件与 hook 都不自己决定播什么。纯函数——所有输入显式传一个对象参数，
// 不读 store、不碰 DOM，也不修改入参。规则分三个模块：
// - 事件音（matchSounds.eventSounds.ts）：一批刚到的事件的合成规则——
//   出牌复合音、罚摸连响、摸牌堆空 / 被跳过 / 换牌 / 手牌轮换、指定颜色 /
//   质疑 / 报抓 UNO / 胜负；
// - 提醒音（matchSounds.prompts.ts）：没有对应事件、靠比较前后两份视图与
//   回合计时判定，排在事件音之后（等这一批事件音播完）；
// - 丰富度（matchSounds.variety.ts）：变体随机与音高 / 音量抖动，经
//   emit 应用到每一条待播。
// 待播项的类型与基准构造在 pendingSound.ts（中立模块，播放器与试听共用）。
// 跨调度的状态（两批最小间隔、同时发声上限）不在规则里——都在
// soundPlayer.ts，本模块保持无状态。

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
  soundEffectEnabled: boolean;
  /** 我的玩家 id：判断出牌者是我还是对手（#39 起产生视角与声像） */
  meId: string;
  /** 上一份对局视图（#43）：提醒音靠比较前后两份视图判定；挂载后第一次
   *  是 undefined——判定时「以前不是我 / 没有这个机会」处理（开局第一手
   *  轮到我也要响），对局数据尚未到达时与 currentMatch 一起为 undefined */
  previousMatch?: MatchView | undefined;
  /** 这一份对局视图（#43）；对局数据尚未到达时 undefined，此时不产生提醒、
   *  事件音按居中处理（座位与方向从它的 players 与 direction 取，#39） */
  currentMatch?: MatchView | undefined;
  /** 上一秒的回合计时剩余毫秒（#43）：滴答按「秒数每减 1」判定；尚无
   *  上一次值（挂载后第一次）或不计时（null）时不产生滴答 */
  previousRemainingMs?: number | null | undefined;
  /** 这一秒的回合计时剩余毫秒（#43）；null 表示该房间不计时 */
  currentRemainingMs?: number | null | undefined;
  /** 随机源：变体选择与音高/音量抖动（hook 传 Math.random，测试注入固定序列） */
  random: () => number;
}

/**
 * 对局状态 → 待播音效列表，按播放顺序排列；没有该响的输出空数组。
 * 「刚到的事件」复用 matchAnimations.incomingEvents（按最长公共前缀找
 * 分叉点），与动画的判定一致。音效开关关闭时输出为空。提醒音排在
 * 事件音之后（等这一批事件音播完，见 promptSounds）。
 */
export function matchSounds(input: MatchSoundsInput): PendingSound[] {
  if (!input.soundEffectEnabled) {
    return [];
  }
  const incoming = incomingEvents(input.processedEvents, input.latestEvents);
  // 座位与出牌方向从对局视图取（视图的 players 与 direction 就是声像换算
  // 要的全部信息）；对局数据尚未到达时 undefined，对手的出牌声照响、按居中
  const matchSeats =
    input.currentMatch === undefined
      ? undefined
      : {
          players: input.currentMatch.players,
          direction: input.currentMatch.direction,
        };
  const eventSounds = eventBatchSounds(
    incoming,
    input.meId,
    matchSeats,
    input.random,
  );
  return [...eventSounds, ...promptSounds(input, eventSounds, incoming)];
}
