// 回合剩余时间的显示格式（issue #9 回合计时）：client-core 每秒给出剩余毫秒数，
// 这里换算成座位牌上显示的秒数与文案。超时判定在服务器，这里只管显示。

/** 剩多少秒以内算「快没了」，界面换醒目样式（加文字加粗，不只靠颜色） */
export const URGENT_THRESHOLD_SECONDS = 10;

export interface TurnCountdown {
  /** 剩余秒数（向上取整）；已到截止时间是 0 */
  seconds: number;
  /** 剩 10 秒以内（含 10 秒整），要换醒目样式 */
  urgent: boolean;
  /** 座位牌上的文案：充裕「23 秒」，醒目「仅剩 8 秒」 */
  label: string;
}

/**
 * 剩余毫秒数 → 倒计时内容；null 表示该房间不计时（单人加 AI、轮到 AI 等），
 * 返回 undefined，界面据此不渲染倒计时。
 */
export function turnCountdown(
  remainingMs: number | null,
): TurnCountdown | undefined {
  if (remainingMs === null) {
    return undefined;
  }
  const seconds = Math.ceil(remainingMs / 1000);
  const urgent = seconds <= URGENT_THRESHOLD_SECONDS;
  return {
    seconds,
    urgent,
    label: urgent ? `仅剩 ${seconds} 秒` : `${seconds} 秒`,
  };
}
