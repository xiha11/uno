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
 * pendingDrawCount 是此刻视图的累计待摸张数（叠加链上，issue #14），
 * 供「叠加 +2」的文案点出累计数；不在等待摸牌回应阶段时省略。
 */
export function recentActionLines(
  batch: ReadonlyArray<MatchEvent>,
  nicknames: ReadonlyArray<NicknameEntry>,
  meId: string,
  pendingDrawCount?: number,
): string[] {
  const options =
    pendingDrawCount === undefined ? undefined : { pendingDrawCount };
  const lines = batch.map((event) =>
    describeEvent(event, nicknames, meId, options),
  );
  return lines.slice(-RECENT_ACTION_MAX_LINES);
}

/** 跨批次累积一次更新的结果：显示的行与要朗读的新增行 */
export interface RecentActionsUpdate {
  /** 累积后的全部行（最多 4 行，新的在最下面） */
  lines: string[];
  /** 这一批新增的行（读屏只朗读这些；与显示的尾部一致） */
  announced: string[];
}

/**
 * 跨批次累积（issue：接受摸牌这类单独动作不再把上一批整批替换掉）：
 * 把这一批事件的文案追加到已有的行后面，只保留最近的 4 行（新的在最下面）；
 * 批次里有开局事件（match_started，新对局开始）时旧内容清空。
 * 返回累积后的行和这一批新增的行——读屏只朗读新增的行，不重读全部。
 * 两个入参都不修改。pendingDrawCount 同 recentActionLines（叠加链上的累计）。
 */
export function appendRecentActionLines(
  lines: ReadonlyArray<string>,
  batch: ReadonlyArray<MatchEvent>,
  nicknames: ReadonlyArray<NicknameEntry>,
  meId: string,
  pendingDrawCount?: number,
): RecentActionsUpdate {
  const options =
    pendingDrawCount === undefined ? undefined : { pendingDrawCount };
  const batchLines = batch.map((event) =>
    describeEvent(event, nicknames, meId, options),
  );
  const keepLast = (rows: string[]): string[] =>
    rows.slice(-RECENT_ACTION_MAX_LINES);
  if (batch.some((event) => event.type === "match_started")) {
    const fresh = keepLast(batchLines);
    return { lines: fresh, announced: fresh };
  }
  return {
    lines: keepLast([...lines, ...batchLines]),
    announced: keepLast(batchLines),
  };
}
