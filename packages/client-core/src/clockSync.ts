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
  // 服务器时钟 − 本地时钟的估计值。单向时间戳的观测偏移 = 真实偏移 − 途中延迟，
  // 只会是真实偏移的下界，延迟越大越偏小；所以第一条样本无条件采纳，
  // 之后取历史观测里的最大值——估计随采样单调逼近真实偏移（可正可负），
  // 一条途中耽搁的消息不会把估计拉差。
  // 没收到过 serverTime 时保持 0，now() 即本地时钟。
  let offsetMs = 0;
  let calibrated = false;

  function estimatedNow(): number {
    return clock.now() + offsetMs;
  }

  return {
    onServerTime(serverTime) {
      const offset = serverTime - clock.now();
      if (!calibrated || offset > offsetMs) {
        offsetMs = offset;
        calibrated = true;
      }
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
