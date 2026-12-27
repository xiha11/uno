import { getView, type Match } from "@uno/shared";
import { chooseAiAction } from "../ai.js";
import { runAutoActionFallback } from "./autoFallback.js";
import { commitAction } from "./roomMatch.js";
import type { Room, RoomContext, RoomPlayer } from "./roomTypes.js";
import { firstPlayerView } from "./snapshot.js";
import { cancelAutoActionTimers, guardTimerCallback } from "./timerOps.js";

// 自动行动：AI 座位和托管的断线真人由服务器代为行动。每次对局状态变化
// （或玩家在线状态变化）后重排，到点走和真人完全相同的提交路径。
// 「提前问一遍策略」定延迟（windowAutoActionDelayMs）和「到点再问」提交
// （runAutoAction）是成对的两问，都在本模块、顺序不变。

/** 自动行动失败（回调抛异常或策略返回 null）后的重试延迟：1 秒后重试一次 */
const AUTO_ACTION_RETRY_DELAY_MS = 1_000;

/**
 * 每次对局状态变化（或玩家在线状态变化）后给需要自动行动的座位排定时器，
 * 到点走和真人完全相同的提交路径。非窗口阶段轮到 AI 或断线真人时排一个；
 * 响应窗口里出牌者和其余玩家都可能有动作（报 UNO、跳牌、抓 UNO），
 * 给策略此刻有动作要做的每个 AI/断线真人各排一个。
 * 在线真人、对局已结束或房间不在对局中时不排。
 */
export function scheduleAutoActionIfNeeded(ctx: RoomContext, room: Room): void {
  cancelAutoActionTimers(room);
  const match = room.match;
  if (room.state !== "match" || match === undefined) {
    return;
  }
  const view = firstPlayerView(room);
  if (view === undefined || view.phase === "finished") {
    return;
  }
  if (view.phase === "response_window") {
    for (const player of room.players) {
      if (!player.isAi && player.session !== undefined) {
        // 在线真人自己行动
        continue;
      }
      const delayMs = windowAutoActionDelayMs(ctx, room, player, match);
      if (delayMs === undefined) {
        // 策略没有要做的动作（例如已报过 UNO 的出牌者）：不排
        continue;
      }
      scheduleAutoAction(ctx, room, player, delayMs);
    }
    return;
  }
  const current = room.players.find(
    (player) => player.playerId === view.currentPlayerId,
  );
  if (current === undefined) {
    return;
  }
  if (!current.isAi && current.session !== undefined) {
    return;
  }
  scheduleAutoAction(ctx, room, current, ctx.autoActionDelayMs);
}

/**
 * 给一个座位排一个自动行动定时器；到点的异常防护和失败重试见 runAutoAction。
 * 失败后的那次重试也登记在这里（isRetry 为 true），状态变化时一并取消。
 */
function scheduleAutoAction(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
  delayMs: number,
  isRetry = false,
): void {
  room.autoActionTimers.push({
    player,
    isRetry: isRetry || undefined,
    cancel: ctx.clock.setTimeout(() => {
      runAutoAction(ctx, room, player, isRetry);
    }, delayMs),
  });
}

/**
 * 响应窗口里一个自动行动座位的延迟，按策略此刻会给出的动作区分：
 * 报 UNO 立刻（aiCallUnoDelayMs）；跳牌的目标时刻以开窗那一刻
 * （room.responseWindow.at）加 aiJumpInMinDelayMs 到 aiJumpInMaxDelayMs
 * 之间注入随机源的值起算，重排时只把延迟收缩为 max(0, 目标时刻 − now)，
 * 不从重排时刻重新起算；抓 UNO 排到窗口打开后的第 aiCatchUnoAtMs 毫秒
 * （窗口已开了一阵时用 max(0, …) 补抓）。
 * 策略没事可做（例如已报过 UNO 的出牌者、换牌窗口）返回 undefined。
 * 窗口阶段的策略不消耗随机数，这里提前问一遍策略不影响后续的随机序列；
 * 到点后 runAutoAction 还会重新问一遍，状态没变时答案一致。
 */
function windowAutoActionDelayMs(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
  match: Match,
): number | undefined {
  const view = getView(match, player.playerId);
  const chosen = chooseAiAction(view, ctx.random);
  if (chosen === null) {
    return undefined;
  }
  const openedAt = room.responseWindow?.at ?? ctx.clock.now();
  if (chosen.type === "call_uno") {
    return ctx.aiCallUnoDelayMs;
  }
  if (chosen.type === "play") {
    const jumpDelayMs =
      ctx.aiJumpInMinDelayMs +
      ctx.random.nextInt(ctx.aiJumpInMaxDelayMs - ctx.aiJumpInMinDelayMs);
    return Math.max(0, openedAt + jumpDelayMs - ctx.clock.now());
  }
  if (chosen.type === "catch_uno") {
    return Math.max(0, ctx.aiCatchUnoAtMs - (ctx.clock.now() - openedAt));
  }
  return ctx.autoActionDelayMs;
}

/**
 * 自动行动失败（回调抛异常，或轮到该座位行动而策略返回 null）后的处理：
 * 第一次失败排一次 1 秒后的重试；重试仍失败就按阶段回退，保证对局不卡死。
 * 异常本身已在 runAutoAction 里记过日志，这里不再重复记。
 */
function handleAutoActionFailure(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
  isRetry: boolean,
): void {
  if (isRetry) {
    runAutoActionFallback(ctx, room, player);
    return;
  }
  scheduleAutoAction(ctx, room, player, AUTO_ACTION_RETRY_DELAY_MS, true);
}

/**
 * 自动行动到点：按 AI 贪心策略（AI 座位和托管的断线真人同一套）决定动作
 * 并提交，commitAction 里接着重排下一位。整段包了异常防护：定时器回调的
 * 任何异常都不冒出定时器，记 console.error（带房间码）后按失败处理。
 * 策略返回 null：响应窗口里没有需要做的事是正常情况，什么都不做；其余
 * 阶段轮到他行动却没有动作属于异常，按失败走重试/回退。
 * 策略给出的动作被规则引擎拒绝（不应该发生）时：先按阶段回退提交最保守
 * 的动作，之后才调用 onAutoActionRejected（单独包 try/catch，回调抛异常
 * 不影响已经落地的回退）。
 */
function runAutoAction(
  ctx: RoomContext,
  room: Room,
  player: RoomPlayer,
  isRetry: boolean,
): void {
  const match = room.match;
  if (room.state !== "match" || match === undefined) {
    return;
  }
  guardTimerCallback(
    room,
    "自动行动定时器回调",
    () => {
      const view = getView(match, player.playerId);
      if (view.phase === "finished") {
        return;
      }
      const chosen = chooseAiAction(view, ctx.random);
      if (chosen === null) {
        if (view.phase === "response_window") {
          // 窗口里不能跳也不能抓（例如已报过 UNO）：没有要做的动作
          return;
        }
        console.error(
          `[uno-server] 房间 ${room.code} 的自动行动没有给出动作（策略返回 null）`,
        );
        handleAutoActionFailure(ctx, room, player, isRetry);
        return;
      }
      const result = commitAction(ctx, room, player.playerId, chosen);
      if (!result.ok) {
        runAutoActionFallback(ctx, room, player);
        try {
          ctx.onAutoActionRejected(player.playerId, chosen, result.reason);
        } catch (error) {
          console.error(
            `[uno-server] 房间 ${room.code} 的 onAutoActionRejected 回调抛出异常`,
            error,
          );
        }
      }
    },
    // 防护记完日志后按失败处理：走重试/回退
    () => handleAutoActionFailure(ctx, room, player, isRetry),
  );
}
