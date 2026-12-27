import { expireResponseWindow } from "@uno/shared";
import { applyMatchResult } from "./roomMatch.js";
import type { Room, RoomContext } from "./roomTypes.js";
import { firstPlayerView } from "./snapshot.js";
import { guardTimerCallback } from "./timerOps.js";

// 响应窗口计时：窗口打开时排一个定时器，到点调规则引擎的到期结算并走
// commitAction 的同一路径广播。窗口记录（room.responseWindow）的维护也
// 在这里：只有窗口新开才重建记录，窗口内的状态变化只重排定时器。

/**
 * 响应窗口计时：窗口打开时排一个定时器，到点调规则引擎的
 * expireResponseWindow 并走 commitAction 的同一路径广播。
 * 时长在开窗那一刻按窗口是否为有 UNO 要报的响应窗口（responseWindow
 * .unoPending）定死，记进 room.responseWindow.timeoutMs；窗口因报 UNO
 * （跳牌房规关闭时）或抓 UNO 成功提前关闭后，下一次状态变化会在这里
 * 取消已无窗口的定时器。同一房间至多一个窗口定时器。
 * 这里同时维护窗口记录（room.responseWindow）：只有窗口新开（出牌者变了，
 * 或从没有窗口进入窗口）才重建记录；窗口里发生报 UNO、抓错、断线等
 * 状态变化时只按「开窗时刻 + 当时定下的时长」重排定时器——窗口时长
 * 固定，不会因为窗口内的动作续期（规格：只有跳牌才为新打出的牌重新开窗）。
 */
export function scheduleWindowTimerIfNeeded(
  ctx: RoomContext,
  room: Room,
): void {
  room.cancelWindowTimer();
  const match = room.match;
  if (room.state !== "match" || match === undefined) {
    room.responseWindow = undefined;
    return;
  }
  const view = firstPlayerView(room);
  const window = view?.responseWindow;
  if (
    view === undefined ||
    view.phase !== "response_window" ||
    window === undefined
  ) {
    room.responseWindow = undefined;
    return;
  }
  if (
    room.responseWindow === undefined ||
    room.responseWindow.playerId !== window.playerId
  ) {
    // 窗口新开：时长在开窗那一刻定死，之后窗口内的动作不改变它
    room.responseWindow = {
      playerId: window.playerId,
      at: ctx.clock.now(),
      timeoutMs: window.unoPending
        ? ctx.unoPendingWindowTimeoutMs
        : ctx.jumpInWindowTimeoutMs,
    };
  }
  const opened = room.responseWindow;
  const delayMs = Math.max(0, opened.at + opened.timeoutMs - ctx.clock.now());
  room.cancelWindowTimer = ctx.clock.setTimeout(() => {
    // 窗口到期结算的任何异常都不允许冒出定时器：吞掉并记录，
    // 对局留在当前状态，由回合期限到点等其它兜底路径处理
    guardTimerCallback(room, "响应窗口定时器回调", () =>
      expireResponseWindowAndBroadcast(ctx, room),
    );
  }, delayMs);
}

/** 响应窗口到点：调规则引擎的到期结算并走 commitAction 的同一路径广播 */
function expireResponseWindowAndBroadcast(ctx: RoomContext, room: Room): void {
  const match = room.match;
  if (room.state !== "match" || match === undefined) {
    return;
  }
  const view = firstPlayerView(room);
  if (view === undefined || view.phase !== "response_window") {
    // 窗口已被报 UNO 或抓 UNO 关闭：什么都不做
    return;
  }
  const result = expireResponseWindow(match);
  if (result.ok) {
    applyMatchResult(ctx, room, result);
  }
}
