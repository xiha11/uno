import { getView } from "@uno/shared";
import { defaultActionForPhase } from "./autoFallback.js";
import { commitAction } from "./roomMatch.js";
import type {
  Room,
  RoomContext,
  RoomPlayer,
  TurnDeadlinePolicy,
} from "./roomTypes.js";
import { firstPlayerView } from "./snapshot.js";
import { guardTimerCallback } from "./timerOps.js";

// 回合计时：一个回合一个期限，覆盖轮到的在线真人在这个回合里的所有阶段
// （等待出牌、等待出摸到的牌、等待选择、等待摸牌回应），不因阶段切换重新
// 计时。到点按当前阶段代为提交，走和真人完全相同的提交路径。

/** 轮到的座位是否由期限计时：必须是轮到的在线真人，且房间里有至少 2 名真人 */
function turnDeadlineEligible(
  room: Room,
  current: RoomPlayer | undefined,
): current is RoomPlayer {
  return (
    current !== undefined &&
    !current.isAi &&
    current.session !== undefined &&
    room.players.filter((player) => !player.isAi).length >= 2
  );
}

/**
 * 按当前的期限记录排定时器；记录缺失或已因期限到点代作过（中间快照不再
 * 计时）就不排。同一房间同一时间至多一个期限定时器。
 */
function armTurnDeadlineTimer(
  ctx: RoomContext,
  room: Room,
  current: RoomPlayer,
): void {
  if (room.turnDeadline === undefined || room.turnDeadline.actedOnTimeout) {
    return;
  }
  const deadlineAt = room.turnDeadline.at;
  room.cancelTurnDeadlineTimer = ctx.clock.setTimeout(() => {
    // 定时器回调的异常防护：期限代作失败不允许带崩整个服务器进程
    guardTimerCallback(room, "回合期限定时器回调", () =>
      runTurnDeadline(ctx, room, current, deadlineAt),
    );
  }, deadlineAt - ctx.clock.now());
}

/** 开一个新期限：从当前时刻起算 turnTimerMs */
function startTurnDeadline(
  ctx: RoomContext,
  room: Room,
  current: RoomPlayer,
): void {
  room.turnDeadline = {
    playerId: current.playerId,
    at: ctx.clock.now() + ctx.turnTimerMs,
    actedOnTimeout: false,
  };
}

/**
 * 回合计时：一个回合一个期限，从该玩家可以行动时开始（规格 217 行）。
 * 轮到在线真人、且房间里的真人（含断线但座位保留的）达到 2 名时才计时。
 * policy 决定什么时候开新期限：
 * - "new_turn"（状态变化后）：「新回合」是「进入等待出牌阶段」这个事件
 *   ——动作、开局、响应窗口到期结算、选色（含期限到点后按 AI 规则的自动
 *   选色）之后进入等待出牌，都从这个时刻起算一个新的 30 秒期限（规格：
 *   同一玩家连着行动两个回合时，期限不沿用上一回合的）；进入其余限时阶段
 *   （等待出摸到的牌、等待选择、等待摸牌回应）是同一回合的延续，期限保持
 *   不变。到点已代为行动过的回合不再重新计时（期限到点代摸后的放弃出牌
 *   紧跟着发生，不另给 30 秒）。
 * - "keep"（断线后重评）：断线不是新回合，轮到的仍是在线真人就保留他原有
 *   的期限（缺记录或记录属于别人时从现在起算一个，不应发生）；轮到的是
 *   断线座位就清掉期限，由自动行动接管。
 * - "restart"（重连后，规格 223 到 227 行：四个限时阶段都受 30 秒期限
 *   约束）：轮到重连的这位真人就从重连时刻起给他排一个新的 30 秒期限
 *   ——断线期间他的期限已被清掉交给托管，收回了控制权就要重新计时；
 *   轮到别人时连定时器都不动，期限原样保留。
 * 单人加 AI 不计时；AI 和断线真人由自动行动接管，不排期限。
 * 每次先取消旧的定时器再判断，同一房间同一时间至多一个期限定时器。
 */
export function scheduleTurnDeadline(
  ctx: RoomContext,
  room: Room,
  policy: TurnDeadlinePolicy,
  player?: RoomPlayer,
): void {
  const current = currentTurnPlayer(room);
  if (policy === "restart" && current !== player) {
    // 轮到的不是重连的这位：期限和定时器都原样保留
    return;
  }
  room.cancelTurnDeadlineTimer();
  if (!turnDeadlineEligible(room, current)) {
    // 不计时：清掉上一回合可能残留的期限记录
    room.turnDeadline = undefined;
    return;
  }
  const newTurn =
    policy === "new_turn" && firstPlayerView(room)?.phase === "awaiting_play";
  if (
    newTurn ||
    policy === "restart" ||
    room.turnDeadline === undefined ||
    room.turnDeadline.playerId !== current.playerId
  ) {
    startTurnDeadline(ctx, room, current);
  }
  armTurnDeadlineTimer(ctx, room, current);
}

/** 轮到谁：对局不在进行中、已结束或座位不存在时是 undefined */
function currentTurnPlayer(room: Room): RoomPlayer | undefined {
  const match = room.match;
  if (room.state !== "match" || match === undefined) {
    return undefined;
  }
  const view = firstPlayerView(room);
  // 响应窗口不计时：期限在窗口结束、下一位玩家可以行动之后才开始
  if (
    view === undefined ||
    view.phase === "finished" ||
    view.phase === "response_window"
  ) {
    return undefined;
  }
  return room.players.find(
    (player) => player.playerId === view.currentPlayerId,
  );
}

/** 回合期限到点：按当前阶段代为提交，走和真人完全相同的提交路径 */
function runTurnDeadline(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
  deadlineAt: number,
): void {
  const match = room.match;
  if (
    room.state !== "match" ||
    match === undefined ||
    room.turnDeadline?.at !== deadlineAt
  ) {
    // 对局已结束或期限已被别的状态变化取代：什么都不做
    return;
  }
  // 这个回合的期限已经用掉：即使代作后仍轮到他，也不再重新计时
  room.turnDeadline.actedOnTimeout = true;
  const view = getView(match, player.playerId);
  if (view.phase === "awaiting_play") {
    // 等待出牌期限到点：代为摸一张；摸到能出的牌也不出，紧接着放弃出牌
    const result = commitAction(ctx, room, player.playerId, {
      type: "draw",
    });
    const after =
      result.ok && room.match !== undefined
        ? getView(room.match, player.playerId)
        : undefined;
    if (after?.phase === "awaiting_play_drawn") {
      commitAction(ctx, room, player.playerId, { type: "keep_drawn" });
    }
    return;
  }
  const action = defaultActionForPhase(match, player.playerId, view);
  if (action !== null) {
    commitAction(ctx, room, player.playerId, action);
    return;
  }
  // 其余阶段（响应窗口等）没有默认动作：什么都不做，期限视为已耗尽
}
