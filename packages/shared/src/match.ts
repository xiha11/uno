// 对局：由「随机种子、房规、座位列表」创建的确定性纯函数规则引擎。实现拆在
// match/ 目录（类型、状态、基础操作（座位推进、洗牌与重洗、摸牌、名次）、
// 牌面判定、效果结算、创建、合法动作、视图查询、牌的落地、响应窗口、各动作
// 实现与分发器）；本文件只做再导出，公开的名字和类型与拆分前保持一致。

export type {
  IllegalActionReason,
  MatchAction,
  MatchEvent,
  MatchOutcome,
  MatchPhase,
  MatchRanking,
  MatchSeat,
  MatchView,
  PendingChoice,
  PendingDraw,
  PlayDirection,
  ResponseWindow,
} from "./match/types.js";
export type { Match, MatchResult } from "./match/state.js";
export { MAX_PLAYERS, RECENT_DISCARDS_MAX } from "./match/state.js";
export { createMatch } from "./match/create.js";
export { getLegalActions } from "./match/legalActions.js";
export {
  getOpeningEvents,
  getView,
  pickAutoColor,
  pickAutoSwapTarget,
} from "./match/view.js";

export { expireResponseWindow } from "./match/responseWindow.js";
export { submitAction } from "./match/submit.js";
