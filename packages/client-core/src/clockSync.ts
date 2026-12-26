import type { Clock } from "./client.js";

// 时钟同步：客户端用每条消息里的服务器时间戳估算时钟偏移，据此换算
// 「服务器时间下的现在」和回合截止时间的剩余毫秒数。超时仍由服务器判定，
// 这里的估计只用于显示。

/** 收到带 serverTime 的消息时校准，并回答「现在服务器时间几点、还剩多久」 */
export interface ClockSync {
  /** 每收到一条带 serverTime 的消息就调用一次 */
  onServerTime(serverTime: number): void;
  /** 估算的当前服务器时间（毫秒时间戳） */
  now(): number;
  /** deadline 为 null（该房间不计时）返回 null；否则返回 max(0, deadline - now()) */
  remainingMs(deadline: number | null): number | null;
}

export function createClockSync({ clock }: { clock: Clock }): ClockSync {
  let offsetMs = 0; // 服务器时钟 − 本地时钟

  function estimatedNow(): number {
    return clock.now() + offsetMs;
  }

  return {
    onServerTime(serverTime) {
      offsetMs = serverTime - clock.now();
    },
    now: estimatedNow,
    remainingMs(deadline) {
      if (deadline === null) {
        return null;
      }
      return Math.max(0, deadline - estimatedNow());
    },
  };
}
