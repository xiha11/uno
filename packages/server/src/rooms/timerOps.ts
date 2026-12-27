import type { DisconnectTimerKind, Room, RoomPlayer } from "./roomTypes.js";

// 定时器的取消操作与回调防护：全量取消、按座位取消，以及包住定时器回调
// 的异常防护。定时器的排期在各自的归属模块（见 split-plan 的定时器归属表）。

/** 取消这个房间里所有自动行动定时器（重排前、房间删除、玩家变动时调用） */
export function cancelAutoActionTimers(room: Room): void {
  for (const timer of room.autoActionTimers) {
    timer.cancel();
  }
  room.autoActionTimers = [];
}

/**
 * 按座位取消登记列表里的定时器（自动行动、断线两套「按座位取消」共用的
 * 写法）：shouldCancel 命中的定时器取消并从列表移除，其余保留原顺序。
 */
export function cancelTimers<T extends { cancel: () => void }>(
  timers: T[],
  shouldCancel: (timer: T) => boolean,
): T[] {
  const remaining: T[] = [];
  for (const timer of timers) {
    if (shouldCancel(timer)) {
      timer.cancel();
    } else {
      remaining.push(timer);
    }
  }
  return remaining;
}

/**
 * 取消一个座位名下的自动行动定时器（重连收回控制权时调用）：
 * 座位回到真人自己手里后，不再替他自动行动；其他座位的定时器保留。
 */
export function cancelAutoActionTimersForSeat(
  room: Room,
  player: RoomPlayer,
): void {
  room.autoActionTimers = cancelTimers(
    room.autoActionTimers,
    (timer) => timer.player === player,
  );
}

/** 取消这个房间里所有断线相关定时器（开局重排、房间删除时调用） */
export function cancelDisconnectTimers(room: Room): void {
  for (const timer of room.disconnectTimers) {
    timer.cancel();
  }
  room.disconnectTimers = [];
}

/**
 * 取消一个座位名下的断线定时器；kind 省略时取消全部用途。
 * 重连收回控制权、座位被移出时调用；其他座位的定时器保留。
 */
export function cancelDisconnectTimersForSeat(
  room: Room,
  player: RoomPlayer,
  kind?: DisconnectTimerKind,
): void {
  room.disconnectTimers = cancelTimers(
    room.disconnectTimers,
    (timer) =>
      timer.player === player && (kind === undefined || timer.kind === kind),
  );
}

/**
 * 定时器回调的异常防护（六个定时器回调共用的写法）：吞掉异常并记日志
 * （带房间码和用途），不允许异常冒出定时器带崩整个服务器进程。
 * onCaught 在记日志后执行（自动行动回调用它走失败重试/回退），它自己
 * 再抛出的异常不做防护，与原先各回调的写法一致。
 */
export function guardTimerCallback(
  room: Room,
  purpose: string,
  fn: () => void,
  onCaught?: () => void,
): void {
  try {
    fn();
  } catch (error) {
    console.error(`[uno-server] 房间 ${room.code} 的${purpose}抛出异常`, error);
    onCaught?.();
  }
}
