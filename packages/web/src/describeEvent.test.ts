import { describe, expect, it } from "vitest";
import type { Card, MatchEvent, MatchRanking } from "@uno/client-core";
import { describeEvent } from "./describeEvent";

// 昵称来源：房间快照的 seats 就满足这个形状（RoomSeat 多出的字段不影响）。
const nicknames = [
  { playerId: "p1", nickname: "阿明" },
  { playerId: "p2", nickname: "小丽" },
];

// 牌面样本：id 只要非空即可，文案只看牌面和颜色。
const red5: Card = { id: "red-5-1", kind: "number", color: "red", value: 5 };
const blueSkip: Card = { id: "blue-skip-1", kind: "skip", color: "blue" };
const wild: Card = { id: "wild-1", kind: "wild" };

const rankings: MatchRanking[] = [
  { playerId: "p1", handCount: 0 },
  { playerId: "p2", handCount: 7 },
];

describe("对局事件的中文提示", () => {
  it("别人打出的牌：昵称 + 打出了 + 卡面说法", () => {
    const event: MatchEvent = { type: "played", playerId: "p1", card: red5 };
    expect(describeEvent(event, nicknames, "p2")).toBe("阿明 打出了 红色 5");
  });

  it("自己打出的牌：称「你」", () => {
    const event: MatchEvent = { type: "played", playerId: "p1", card: red5 };
    expect(describeEvent(event, nicknames, "p1")).toBe("你 打出了 红色 5");
  });

  it("功能牌和万能牌的说法与卡面无障碍标签一致", () => {
    const skipPlay: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: blueSkip,
    };
    const wildPlay: MatchEvent = { type: "played", playerId: "p1", card: wild };
    expect(describeEvent(skipPlay, nicknames, "p2")).toBe(
      "阿明 打出了 蓝色 跳过",
    );
    expect(describeEvent(wildPlay, nicknames, "p2")).toBe("阿明 打出了 万能牌");
  });

  it("对局结束：获胜者是别人用昵称，是自己称「你」", () => {
    const othersWin: MatchEvent = {
      type: "finished",
      winnerId: "p1",
      rankings,
    };
    const meWin: MatchEvent = { type: "finished", winnerId: "p2", rankings };
    expect(describeEvent(othersWin, nicknames, "p2")).toBe("阿明 获胜");
    expect(describeEvent(meWin, nicknames, "p2")).toBe("你 获胜");
  });

  it("摸牌：昵称 + 张数；自己摸称「你」", () => {
    const drew: MatchEvent = { type: "drew", playerId: "p2", count: 2 };
    const meDrew: MatchEvent = { type: "drew", playerId: "p2", count: 1 };
    expect(describeEvent(drew, nicknames, "p1")).toBe("小丽 摸了 2 张牌");
    expect(describeEvent(meDrew, nicknames, "p2")).toBe("你 摸了 1 张牌");
  });

  it("两堆都空没摸到牌：说明没摸到且回合结束", () => {
    const event: MatchEvent = { type: "no_draw", playerId: "p1" };
    expect(describeEvent(event, nicknames, "p2")).toBe(
      "阿明 没摸到牌，回合结束",
    );
  });

  it("被跳过：别人用昵称，自己称「你」", () => {
    const otherSkipped: MatchEvent = { type: "skipped", playerId: "p1" };
    const meSkipped: MatchEvent = { type: "skipped", playerId: "p2" };
    expect(describeEvent(otherSkipped, nicknames, "p2")).toBe("阿明 被跳过");
    expect(describeEvent(meSkipped, nicknames, "p2")).toBe("你 被跳过");
  });

  it("选色：谁选了哪种颜色，自己称「你」", () => {
    const otherChose: MatchEvent = {
      type: "color_chosen",
      playerId: "p1",
      color: "green",
    };
    const meChose: MatchEvent = {
      type: "color_chosen",
      playerId: "p2",
      color: "red",
    };
    expect(describeEvent(otherChose, nicknames, "p2")).toBe("阿明 选择了 绿色");
    expect(describeEvent(meChose, nicknames, "p2")).toBe("你 选择了 红色");
  });

  it("出牌方向反转：带调换后的新方向", () => {
    const toBackward: MatchEvent = {
      type: "direction_reversed",
      direction: "backward",
    };
    const toForward: MatchEvent = {
      type: "direction_reversed",
      direction: "forward",
    };
    expect(describeEvent(toBackward, nicknames, "p1")).toBe(
      "出牌方向反转，现在反向",
    );
    expect(describeEvent(toForward, nicknames, "p1")).toBe(
      "出牌方向反转，现在正向",
    );
  });

  it("对局开始：首张牌的说法与卡面标签一致", () => {
    const event: MatchEvent = {
      type: "match_started",
      openingCard: blueSkip,
      direction: "forward",
    };
    expect(describeEvent(event, nicknames, "p1")).toBe(
      "对局开始，首张是 蓝色 跳过",
    );
  });

  it("昵称来源里查不到的玩家：显示「未知玩家」", () => {
    const event: MatchEvent = { type: "skipped", playerId: "pX" };
    expect(describeEvent(event, nicknames, "p1")).toBe("未知玩家 被跳过");
  });

  it("不认识的事件类型：返回通用提示「对局继续」，不抛错", () => {
    // 之后规则线会新增事件类型；协议宽松解码下旧客户端可能直接收到它们。
    const unknown = {
      type: "hypothetical_swap",
      playerId: "p1",
    } as unknown as MatchEvent;
    expect(describeEvent(unknown, nicknames, "p1")).toBe("对局继续");
  });
});
