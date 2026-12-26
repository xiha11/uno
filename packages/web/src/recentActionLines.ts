import type { MatchEvent } from "@uno/client-core";
import { describeEvent, type NicknameEntry } from "./describeEvent";

// 最近动作提示的文案纯函数（issue #11 修复）：把「最近一批」对局事件
// 翻译成一行一条的中文文案。之前只显示最后一条事件，一串动作看不全
// （例如 AI 质疑 +4 只能看到「摸了 4 张牌」）；现在整批都显示。
// 文件名避开 RecentActions.tsx：Windows 大小写不敏感，同名会被解析到组件。

/** 最多显示的行数；超过时只保留最近的几行 */
export const RECENT_ACTION_MAX_LINES = 4;

/**
 * 一批事件的文案，每条一行、按事件原顺序（一批之内保持先出牌、后摸牌）。
 * 超过上限时只保留最近的几行；空批次返回空数组（调用处显示占位文案）。
 */
export function recentActionLines(
  batch: ReadonlyArray<MatchEvent>,
  nicknames: ReadonlyArray<NicknameEntry>,
  meId: string,
): string[] {
  const lines = batch.map((event) => describeEvent(event, nicknames, meId));
  return lines.slice(-RECENT_ACTION_MAX_LINES);
}
