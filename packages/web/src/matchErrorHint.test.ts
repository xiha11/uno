import { describe, expect, it } from "vitest";
import type { ErrorMessage } from "@uno/client-core";
import { MATCH_ERROR_VISIBLE_MS, matchErrorHintUpdate } from "./matchErrorHint";

// 对局中被拒提示的显示状态（前端修复五）：服务器拒绝（如连点两次「摸一张」
// 的第二次）不再挂在房间页底部的错误区块——那里在 1280×720 下只露出上半截、
// 且整局不消失——改到牌桌操作区里手牌和按钮附近，几秒后自动消失；
// 开始新对局或进入结算时 store 层把错误清掉（桥接处判 startsNewMatch 与
// 结算态），牌桌不再渲染提示。
// 时间不在状态机里：到期消失由组件的定时器发 dismiss，测试不依赖真实时间。

const notYourTurn: ErrorMessage = {
  type: "error",
  code: "illegal_action",
  message: "还没轮到你",
};

describe("对局中被拒提示的显示状态", () => {
  it("收到服务器拒绝：显示错误文案", () => {
    expect(
      matchErrorHintUpdate({ kind: "server_error", error: notYourTurn }),
    ).toEqual({ text: "还没轮到你" });
  });

  it("另一条拒绝（组件换 key 重挂载后）：显示它自己的文案", () => {
    const other: ErrorMessage = {
      type: "error",
      code: "illegal_action",
      message: "这张牌现在不能出",
    };
    expect(
      matchErrorHintUpdate({ kind: "server_error", error: other }),
    ).toEqual({ text: "这张牌现在不能出" });
  });

  it("显示到期（组件定时器发 dismiss）：清除，不显示", () => {
    expect(matchErrorHintUpdate({ kind: "dismiss" })).toEqual({
      text: undefined,
    });
  });

  it("显示时长是 4 秒", () => {
    expect(MATCH_ERROR_VISIBLE_MS).toBe(4000);
  });
});
