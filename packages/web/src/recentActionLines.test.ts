import { describe, expect, it } from "vitest";
import type { Card, MatchEvent } from "@uno/client-core";
import { recentActionLines } from "./recentActionLines";

// 昵称来源：房间快照的 seats 就满足这个形状。
const nicknames = [
  { playerId: "p1", nickname: "阿明" },
  { playerId: "p2", nickname: "小丽" },
];

// 牌面样本：文案只看牌面和颜色，id 非空即可。
const wildDrawFour: Card = {
  id: "wild_draw_four-1",
  kind: "wild_draw_four",
};

describe("最近动作的整批文案", () => {
  it("一批多条：每条一行，按事件原顺序（先出牌、后摸牌）", () => {
    // AI 出 +4 选色后被质疑：同一批快照附带的事件串（我是被指到的 p2）。
    const batch: MatchEvent[] = [
      {
        type: "played",
        playerId: "p1",
        card: wildDrawFour,
      },
      {
        type: "color_chosen",
        playerId: "p1",
        color: "green",
      },
      {
        type: "challenged",
        challengerId: "p2",
        accusedId: "p1",
        success: true,
      },
      {
        type: "wild_draw_four_returned",
        playerId: "p1",
        color: "red",
      },
      { type: "drew", playerId: "p1", count: 4 },
    ];
    // 一批 5 条超过上限：显示最近 4 行（最前面的「打出了 +4」被截掉），顺序不变。
    expect(recentActionLines(batch, nicknames, "p2")).toEqual([
      "阿明 选择了 绿色",
      "你 质疑了 阿明，质疑成功",
      "阿明 收回了 +4，当前颜色恢复为 红色",
      "阿明 摸了 4 张牌",
    ]);
  });

  it("一批 4 条以内：全部显示，顺序不变", () => {
    const batch: MatchEvent[] = [
      { type: "skipped", playerId: "p1" },
      { type: "played", playerId: "p1", card: wildDrawFour },
      { type: "drew", playerId: "p2", count: 2 },
    ];
    expect(recentActionLines(batch, nicknames, "p2")).toEqual([
      "阿明 被跳过",
      "阿明 打出了 +4",
      "你 摸了 2 张牌",
    ]);
  });

  it("超过 4 行：只保留最近的 4 行，顺序不变", () => {
    const batch: MatchEvent[] = [
      { type: "skipped", playerId: "p1" },
      { type: "drew", playerId: "p1", count: 1 },
      { type: "drew", playerId: "p1", count: 2 },
      { type: "drew", playerId: "p1", count: 3 },
      { type: "drew", playerId: "p1", count: 4 },
      { type: "drew", playerId: "p1", count: 5 },
    ];
    expect(recentActionLines(batch, nicknames, "p2")).toEqual([
      "阿明 摸了 2 张牌",
      "阿明 摸了 3 张牌",
      "阿明 摸了 4 张牌",
      "阿明 摸了 5 张牌",
    ]);
  });

  it("一批一条：一行文案", () => {
    const batch: MatchEvent[] = [{ type: "skipped", playerId: "p2" }];
    expect(recentActionLines(batch, nicknames, "p1")).toEqual(["小丽 被跳过"]);
  });

  it("人称跟随收视图的玩家：自己称「你」", () => {
    const batch: MatchEvent[] = [
      {
        type: "challenged",
        challengerId: "p2",
        accusedId: "p1",
        success: false,
      },
      { type: "drew", playerId: "p2", count: 6 },
    ];
    expect(recentActionLines(batch, nicknames, "p2")).toEqual([
      "你 质疑了 阿明，质疑失败",
      "你 摸了 6 张牌",
    ]);
  });

  it("空批次：没有行（组件显示占位）", () => {
    expect(recentActionLines([], nicknames, "p1")).toEqual([]);
  });
});
