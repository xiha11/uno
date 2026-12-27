import { describe, expect, it } from "vitest";
import type { Card, MatchEvent } from "@uno/client-core";
import {
  appendRecentActionLines,
  recentActionLines,
} from "./recentActionLines";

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
const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };

const skippedP1: MatchEvent = { type: "skipped", playerId: "p1" };
const drewP1Two: MatchEvent = { type: "drew", playerId: "p1", count: 2 };
const newStarted: MatchEvent = {
  type: "match_started",
  openingCard: red5,
  direction: "forward",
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

describe("最近动作的跨批次累积", () => {
  it("新一批追加在已有行的后面，朗读的只有新增的行", () => {
    // 接受摸牌是单独的一次动作（新一批只有一条）：之前「你 摸了 4 张牌」
    // 把上一批整批替换掉，看不出是谁打的、为什么摸——修后追加在后面
    const existing = ["阿明 打出了 +4", "阿明 选择了 绿色"];
    const update = appendRecentActionLines(
      existing,
      [{ type: "drew", playerId: "p2", count: 4 }],
      nicknames,
      "p2",
    );
    expect(update.lines).toEqual([
      "阿明 打出了 +4",
      "阿明 选择了 绿色",
      "你 摸了 4 张牌",
    ]);
    expect(update.announced).toEqual(["你 摸了 4 张牌"]);
  });

  it("累积超过 4 行：显示只留最近的 4 行，朗读仍是这一批新增的行", () => {
    const existing = [
      "阿明 被跳过",
      "阿明 摸了 2 张牌",
      "阿明 摸了 3 张牌",
      "阿明 摸了 4 张牌",
    ];
    const update = appendRecentActionLines(
      existing,
      [skippedP1],
      nicknames,
      "p2",
    );
    expect(update.lines).toEqual([
      "阿明 摸了 2 张牌",
      "阿明 摸了 3 张牌",
      "阿明 摸了 4 张牌",
      "阿明 被跳过",
    ]);
    expect(update.announced).toEqual(["阿明 被跳过"]);
  });

  it("一批就有 5 条：显示和朗读都只留这批最近 4 条（与可见内容一致）", () => {
    const update = appendRecentActionLines(
      ["阿明 被跳过"],
      [
        drewP1Two,
        { type: "drew", playerId: "p1", count: 3 },
        { type: "drew", playerId: "p1", count: 4 },
        { type: "drew", playerId: "p1", count: 5 },
        { type: "drew", playerId: "p1", count: 6 },
      ],
      nicknames,
      "p2",
    );
    expect(update.lines).toEqual([
      "阿明 摸了 3 张牌",
      "阿明 摸了 4 张牌",
      "阿明 摸了 5 张牌",
      "阿明 摸了 6 张牌",
    ]);
    expect(update.announced).toEqual([
      "阿明 摸了 3 张牌",
      "阿明 摸了 4 张牌",
      "阿明 摸了 5 张牌",
      "阿明 摸了 6 张牌",
    ]);
  });

  it("批次里有开局事件：旧对局的行清空，只显示这一批", () => {
    const update = appendRecentActionLines(
      ["阿明 被跳过", "阿明 摸了 2 张牌"],
      [newStarted, skippedP1],
      nicknames,
      "p2",
    );
    expect(update.lines).toEqual(["对局开始，首张是 红色 5", "阿明 被跳过"]);
    expect(update.announced).toEqual([
      "对局开始，首张是 红色 5",
      "阿明 被跳过",
    ]);
  });

  it("开局批次超过 4 条：同样只留最近的 4 条", () => {
    const update = appendRecentActionLines(
      ["上一局的旧内容"],
      [
        newStarted,
        drewP1Two,
        skippedP1,
        { type: "drew", playerId: "p1", count: 3 },
        { type: "drew", playerId: "p1", count: 4 },
      ],
      nicknames,
      "p2",
    );
    expect(update.lines).toEqual([
      "阿明 摸了 2 张牌",
      "阿明 被跳过",
      "阿明 摸了 3 张牌",
      "阿明 摸了 4 张牌",
    ]);
    expect(update.announced).toEqual(update.lines);
  });

  it("入参的行数组不被修改", () => {
    const existing = ["阿明 被跳过"];
    appendRecentActionLines(existing, [drewP1Two], nicknames, "p1");
    expect(existing).toEqual(["阿明 被跳过"]);
  });
});

// 叠加（issue #14，前端修复五）：叠加动作打出的 +2/+4 事件自带 stacked 与
// 累计张数，文案直接用事件字段，不再由调用方从视图传 pendingDrawCount。
describe("最近动作里的叠加文案", () => {
  const stackedDrawTwo: MatchEvent = {
    type: "played",
    playerId: "p1",
    card: { id: "red-draw_two-1", kind: "draw_two", color: "red" },
    stacked: true,
    drawCount: 6,
  };

  it("叠加的 +2：显示「叠加 +2，累计要摸 N 张」", () => {
    expect(recentActionLines([stackedDrawTwo], nicknames, "p2")).toEqual([
      "阿明 叠加 +2，累计要摸 6 张",
    ]);
  });

  it("链头那张普通打出的 +2（没有叠加字段）：按普通打出的文案", () => {
    const plainDrawTwo: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: { id: "red-draw_two-1", kind: "draw_two", color: "red" },
    };
    expect(recentActionLines([plainDrawTwo], nicknames, "p2")).toEqual([
      "阿明 打出了 红色 +2",
    ]);
  });

  it("跨批次累积同样点出累计数", () => {
    const update = appendRecentActionLines(
      ["阿明 打出了 红色 +2"],
      [{ ...stackedDrawTwo, drawCount: 4 }],
      nicknames,
      "p2",
    );
    expect(update.lines).toEqual([
      "阿明 打出了 红色 +2",
      "阿明 叠加 +2，累计要摸 4 张",
    ]);
    expect(update.announced).toEqual(["阿明 叠加 +2，累计要摸 4 张"]);
  });
});
