import type { ErrorMessage } from "@uno/client-core";

// 对局中被拒提示的显示状态（前端修复五）：服务器拒绝（如连点两次「摸一张」
// 的第二次被拒）不再挂在房间页底部的错误区块——那里在 1280×720 下只露出
// 上半截、页面多出滚动条、且整局不消失——改到牌桌操作区里手牌和按钮附近
// （MatchTable 的 .actionHint 占位，不撑高页面），几秒后自动消失。
// 纯状态机 + 组件接线：到期消失由组件的定时器发 dismiss（时间不进状态机，
// 测试不依赖真实时间）；store 层清错误（开始新对局判 startsNewMatch、
// 进入结算判 roomPageView）时发 cleared。

/** 被拒提示显示多久（毫秒）后自动消失 */
export const MATCH_ERROR_VISIBLE_MS = 4000;

/** 对局中被拒提示的显示状态：text 是此刻操作区显示的文案，不显示时是 undefined */
export interface MatchErrorHintState {
  text: string | undefined;
}

/** 推进对局中被拒提示的事件 */
export type MatchErrorHintEvent =
  | { kind: "server_error"; error: ErrorMessage } // 服务器拒绝了一次操作
  | { kind: "dismiss" }; // 显示到期（组件定时器到点）

/**
 * 推进对局中被拒提示（纯函数）：新的拒绝显示它的文案（替换旧的——新文案
 * 覆盖当前显示），到期后不再显示。「开始新对局/进入结算时清除」由 store 层
 * 把 error 清成 undefined 表达——牌桌不再渲染这个提示（判 startsNewMatch
 * 与 roomPageView）。
 */
export function matchErrorHintUpdate(
  event: MatchErrorHintEvent,
): MatchErrorHintState {
  switch (event.kind) {
    case "server_error":
      return { text: event.error.message };
    case "dismiss":
      return { text: undefined };
  }
}
