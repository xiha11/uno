// 对局的公共类型：阶段、动作、事件、结算与视图，包外和界面都从这里取。

import type { Card, Color } from "../cards.js";

/** 对局的阶段，与规格阶段表一一对应（顺序即表中顺序） */
export type MatchPhase =
  | "awaiting_play" // 等待出牌
  | "awaiting_choice" // 等待选择（万能牌/+4 选颜色、7 选换牌对象）
  | "response_window" // 响应窗口（报 UNO、抓 UNO、跳牌）
  | "awaiting_draw_response" // 等待摸牌回应（质疑、叠加、接受摸牌）
  | "awaiting_play_drawn" // 等待出摸到的牌
  | "finished"; // 已结束

/** 出牌方向：回合在座位之间传递的方向；forward 沿座位排列，backward 逆座位排列 */
export type PlayDirection = "forward" | "backward";

/** 玩家提交的动作 */
export type MatchAction =
  | { type: "play"; cardId: string } // 出一张手牌
  | { type: "draw" } // 摸一张
  | { type: "play_drawn"; cardId: string } // 出刚摸到的那张
  | { type: "keep_drawn" } // 放弃出刚摸到的牌
  | { type: "choose_color"; color: Color } // 万能牌落地后选当前颜色
  | { type: "choose_swap_target"; targetPlayerId: string } // 7/0 换牌：打出 7 后选要交换手牌的对象（房规）
  | { type: "challenge" } // 质疑：被 +4 指到的玩家怀疑出牌者手里仍有同色牌
  | { type: "stack"; cardId: string } // 叠加：出自己的 +2/+4 把累计张数转给下一位（房规）
  | { type: "accept_draw" } // 接受被迫摸的牌
  | { type: "call_uno" } // 报 UNO：响应窗口内打出者宣告只剩一张
  | { type: "catch_uno"; targetPlayerId: string }; // 抓 UNO：响应窗口内其他玩家指出没报 UNO 的打出者

/** 动作被拒的原因 */
export type IllegalActionReason =
  | "not_your_turn" // 还没轮到这名玩家
  | "wrong_phase" // 对局不处于这个动作对应的阶段
  | "illegal_card" // 这张牌现在不能出（不是数字牌，或颜色数字都不匹配）
  | "unknown_card"; // 这张牌不在该玩家的手牌里

/** 结算名次里的一项：玩家的剩余手牌数；不包含手牌内容 */
export interface MatchRanking {
  playerId: string;
  handCount: number;
}

/** 对局的结算数据：获胜者和按剩余张数升序的名次，与 finished 事件的内容一致 */
export interface MatchOutcome {
  winnerId: string;
  rankings: MatchRanking[];
}

/** 对局里发生的事：界面只靠事件和自己的视图就能展示对局经过 */
export type MatchEvent =
  | { type: "match_started"; openingCard: Card; direction: PlayDirection } // 对局创建：翻出的首张和抽到的出牌方向
  | {
      type: "played"; // 一张牌落地
      playerId: string;
      card: Card;
      /** 叠加房规：这张牌是叠加动作（stack）打出的；普通打出没有这个字段 */
      stacked?: boolean;
      /**
       * 叠加房规：叠加落地后的累计要摸张数（+2 是之前累计加 2，+4 是之前累计
       * 加 4，+4 选色前的文案与选色后的累计一致）；普通打出没有这个字段
       */
      drawCount?: number;
      /**
       * 跳牌房规：这张牌是响应窗口里跳牌（出牌者不是当时轮到的座位）打出的；
       * 普通打出和叠加动作都没有这个字段（叠加与跳牌同开时跳入的 +2 两者都带）
       */
      jumpedIn?: boolean;
    }
  | { type: "drew"; playerId: string; count: number } // 摸到了 count 张牌（不含牌的内容）
  | { type: "no_draw"; playerId: string } // 摸牌堆和弃牌堆都空，没有摸到牌，回合结束
  | { type: "skipped"; playerId: string } // 一名玩家被跳过，失去了回合
  | { type: "direction_reversed"; direction: PlayDirection } // 出牌方向调换后的新方向
  | { type: "color_chosen"; playerId: string; color: Color } // 万能牌/+4 落地前，打出者选定了当前颜色
  | {
      type: "hands_swapped"; // 7/0 换牌：打出 7 的玩家和选定对象交换了整手牌（不含手牌内容）
      playerId: string; // 打出 7 的玩家
      targetPlayerId: string; // 和他换牌的对象
    }
  | {
      type: "hands_rotated"; // 7/0 换牌：打出 0 后所有手牌沿出牌方向轮换（不含手牌内容）
      direction: PlayDirection; // 轮换时的出牌方向
    }
  | {
      type: "challenged"; // 一名玩家对 +4 的出牌者发起质疑，事件带双方和成败
      challengerId: string;
      accusedId: string;
      success: boolean;
    }
  | {
      type: "wild_draw_four_returned"; // 质疑成功：出牌者收回那张 +4，当前颜色恢复为 color
      playerId: string;
      color: Color;
    }
  | { type: "uno_called"; playerId: string } // 打出者在响应窗口内报了 UNO
  | {
      type: "uno_caught"; // 没报 UNO 的打出者被抓：playerId 是被罚的人
      playerId: string;
      byPlayerId: string;
    }
  | {
      type: "uno_catch_failed"; // 抓错了：打出者已经报过 UNO，没有惩罚
      byPlayerId: string;
      targetPlayerId: string;
    }
  | { type: "finished"; winnerId: string; rankings: MatchRanking[] }; // 对局结束：获胜者和按剩余张数升序的名次

/** 视图里的一个座位：只给出张数，不含手牌内容 */
export interface MatchSeat {
  playerId: string;
  isAi: boolean;
  handCount: number;
}

/** 被迫摸牌的信息：处于「等待摸牌回应」阶段时所有玩家都能看到要摸的张数 */
export interface PendingDraw {
  count: number;
  /** 收视图的玩家本人能否质疑（被 +4 指到的玩家本人是 true，其它人看到 false） */
  canChallenge: boolean;
}

/** 响应窗口的信息：处于「响应窗口」阶段时所有玩家都能看到打出者和报 UNO 与否 */
export interface ResponseWindow {
  /** 打出了倒数第二张牌、正在等待响应的玩家 */
  playerId: string;
  /** 打出者是否已经在窗口内报了 UNO */
  unoCalled: boolean;
  /** 这个窗口能不能用来跳牌（跳牌房规开启，且窗口对应的牌是数字牌或功能牌） */
  jumpIn: boolean;
  /** 这是不是一个有 UNO 要报的响应窗口：打出者打出的是倒数第二张（且不是换牌那次出牌），能报能抓 */
  unoPending: boolean;
}

/** 等待选择的信息：处于「等待选择」阶段时存在，所有玩家都能看到轮到谁（currentPlayerId）和他在选什么 */
export type PendingChoice = { kind: "color" } | { kind: "swap_target" };

/** 按玩家过滤的只读视图：自己的手牌完整可见，别人的只有张数，摸牌堆只有张数 */
export interface MatchView {
  phase: MatchPhase;
  /** 轮到谁出牌 */
  currentPlayerId: string;
  direction: PlayDirection;
  /** 当前颜色；等待选择（万能牌/+4 已打出但还没选颜色）时是 null */
  currentColor: Color | null;
  /** 弃牌堆顶的牌 */
  discardTop: Card;
  /**
   * 弃牌堆最近打出的牌，最多 RECENT_DISCARDS_MAX 张，按打出先后排，末尾是顶张；
   * 重洗后弃牌堆只剩顶张，这组牌也随之只剩 1 张。可能不存在：客户端缓存的
   * 升级前旧快照没有这个字段。质疑成功、出牌者收回 +4 后，它自然不在这里
   * （引擎已把它从弃牌堆弹回手牌）。
   */
  recentDiscards?: Card[];
  /** 摸牌堆剩下的张数 */
  drawPileCount: number;
  /** 收视图的玩家自己的手牌，已按 sortHand 的规则排序 */
  hand: Card[];
  /** 全部座位，按座位顺序排列 */
  players: MatchSeat[];
  /** 该玩家此刻可以提交的动作；不轮到他时是空数组 */
  legalActions: MatchAction[];
  /** 处在「等待出摸到的牌」阶段且轮到他时，是他刚摸到的那张牌；其它情况下这个字段不存在 */
  drawnCard?: Card;
  /** 处在「等待摸牌回应」阶段时存在：轮到的玩家要摸的张数，所有玩家都看得到 */
  pendingDraw?: PendingDraw;
  /** 处在「响应窗口」阶段时存在：打出者和报 UNO 与否，所有玩家都看得到 */
  responseWindow?: ResponseWindow;
  /** 处在「等待选择」阶段时存在：轮到的玩家在选颜色还是选换牌对象，所有玩家都看得到 */
  pendingChoice?: PendingChoice;
  /** 对局的结算数据；阶段为「已结束」时存在，内容和 finished 事件一致 */
  result?: MatchOutcome;
}
