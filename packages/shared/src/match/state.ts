// 对局的内部状态：不透明句柄 Match、座位数与起手张数常量、状态类型
// （含阶段专属的待结算内容），以及按改动组装新状态的 nextState。
// 状态只通过本目录的公共函数访问，随机数发生器状态存在 MatchState.rng 里。

import type { Card, Color } from "../cards.js";
import type { HouseRules } from "../protocol.js";
import type { RngState } from "../random.js";
import type {
  IllegalActionReason,
  MatchEvent,
  MatchOutcome,
  MatchPhase,
  PlayDirection,
} from "./types.js";

/** 对局状态的不透明类型：调用方只通过公共函数访问，字段随时可能调整 */
export const stateKey = Symbol("uno.match");
export interface Match {
  readonly [stateKey]: MatchState;
}

/** 提交动作的结果：非法动作返回原因，不抛异常 */
export type MatchResult =
  | { ok: true; match: Match; events: MatchEvent[] }
  | { ok: false; reason: IllegalActionReason };

/** 座位数下限：至少两名玩家才能开始对局 */
export const MIN_PLAYERS = 2;
/** 座位数上限：一副 108 张的牌最多发 8 人（房间座位上限同用这一个值） */
export const MAX_PLAYERS = 8;
/** 每名玩家的起手张数 */
export const HAND_SIZE = 7;
/** 视图里「弃牌堆最近的牌」的张数上限：最多看得到最近打出的 5 张 */
export const RECENT_DISCARDS_MAX = 5;

/**
 * 等待选择阶段里待结算的内容。kind 是 "color" 时是万能牌或 +4：打出者已经把它
 * 打上弃牌堆顶，选定颜色后才结算效果。advanceAfterChoice 表示选完后是否把回合
 * 交给下一位——打出的牌要交（+4 交给的是被迫摸牌的下家），开局翻出的首张不交
 * （起始玩家接着出牌）。previousColor 是打出这张牌之前的当前颜色（质疑成功后
 * 恢复用；开局翻出的首张之前没有颜色，是 null）。challengeable 只对 +4 有意义：
 * 打出那一刻打出者手里是否有打出前当前颜色的牌（质疑成败的判定依据），
 * 不出现在任何视图里。stackDrawCount 是叠加房规下的累计张数（不含这张 +4
 * 自己的 4 张）：叠加一张 +4 时选完颜色后累计 stackDrawCount + 4；普通打出的
 * 万能牌/+4 是 0。kind 是 "swap_target" 时是 7/0 换牌房规打出的一张 7：
 * 打出者选定交换手牌的对象后再落地（见 chooseSwapTarget）。
 * 两种情况都不出现在任何视图里，视图只有 kind（见 PendingChoice）。
 */
export type PendingChoiceState =
  | {
      kind: "color";
      card: Card;
      actorIndex: number;
      advanceAfterChoice: boolean;
      previousColor: Color | null;
      challengeable: boolean;
      stackDrawCount: number;
    }
  | { kind: "swap_target"; card: Card; actorIndex: number };

/**
 * 等待摸牌回应阶段里待结算的 +4：由哪位玩家打出、打出之前的当前颜色、
 * 打出那一刻他手里是否有打出前当前颜色的牌（质疑成败的判定依据）。
 * 这个事实只存在对局状态里，不出现在任何玩家的视图里；其它阶段是 null。
 */
export interface PendingDrawFour {
  actorIndex: number;
  previousColor: Color;
  challengeable: boolean;
}

/**
 * 响应窗口阶段里待结算的牌：打出者打出的是倒数第二张，牌已上弃牌堆顶、
 * 颜色已定，效果等窗口关闭后才结算。card 就是那张牌；drawFour 只对 +4 有意义
 * （打出之前的当前颜色和质疑判定，与 PendingDrawFour 的内容一致）；
 * stackDrawCount 是叠加房规下已经累计的张数（叠加动作出牌时非 0）。
 * suppressUno 是 7/0 换牌的标记：这张牌的落地里带了换牌（打出 7 后交换、
 * 打出 0 后轮换），这次出牌不打开有 UNO 要报的响应窗口——窗口里没有报 UNO 和抓 UNO，
 * 只有跳牌（打出者也不需要报）。普通开窗是 false。
 */
export interface PendingWindow {
  card: Card;
  actorIndex: number;
  unoCalled: boolean;
  /**
   * 这是不是一个有 UNO 要报的响应窗口：打出者打出之后手牌正好 1 张，且不是换牌那次出牌。
   * 窗口内抓 UNO 成功后置 false（UNO 已决：不能再抓、打出者不能补报），
   * 窗口本身按跳牌窗口继续留到到期。
   */
  unoPending: boolean;
  drawFour: { previousColor: Color; challengeable: boolean } | null;
  stackDrawCount: number;
  suppressUno: boolean;
}

/** 对局的内部状态；只通过本模块的公共函数访问 */
export interface MatchState {
  phase: MatchPhase;
  houseRules: HouseRules;
  /** 发生器状态：洗牌、重洗、摸牌堆重洗等所有随机性的来源 */
  rng: RngState;
  players: ReadonlyArray<{ playerId: string; isAi: boolean }>;
  /** 与 players 同序的手牌 */
  hands: Card[][];
  /** 摸牌堆，数组末尾是堆顶 */
  drawPile: Card[];
  /** 弃牌堆，数组末尾是堆顶 */
  discardPile: Card[];
  currentPlayerIndex: number;
  direction: PlayDirection;
  /** 当前颜色；等待选择阶段（颜色未定）是 null */
  currentColor: Color | null;
  /** 等待出摸到的牌阶段里刚摸到的那张牌；其它阶段是 null */
  drawnCard: Card | null;
  /** 等待选择阶段里待结算的内容（万能牌/+4 选色、7/0 换牌的选对象）；其它阶段是 null */
  pendingChoice: PendingChoiceState | null;
  /** 等待摸牌回应阶段里轮到的玩家要摸的张数；其它阶段是 0 */
  pendingDrawCount: number;
  /** 等待摸牌回应阶段里待质疑的 +4 及其判定依据；摸牌不是 +4 造成时是 null */
  pendingDrawFour: PendingDrawFour | null;
  /** 响应窗口阶段里待结算的牌；其它阶段是 null */
  responseWindow: PendingWindow | null;
  /** 创建对局时发生的事件（match_started 在前，其后是首张效果），顺序固定 */
  openingEvents: MatchEvent[];
  /** 对局结束时的结算数据；其它阶段是 null */
  result: MatchOutcome | null;
}

/** 组装一个新对局状态（所有数组都是新的，不与旧状态共享）；阶段专属字段默认清空 */
export function nextState(
  state: MatchState,
  changes: Partial<MatchState> & {
    hands: Card[][];
    drawPile: Card[];
    discardPile: Card[];
  },
): Match {
  return {
    [stateKey]: {
      ...state,
      drawnCard: null,
      pendingChoice: null,
      pendingDrawCount: 0,
      pendingDrawFour: null,
      responseWindow: null,
      ...changes,
    },
  };
}
