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
const redDrawTwo: Card = {
  id: "red-draw_two-1",
  kind: "draw_two",
  color: "red",
};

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

  // 质疑与响应窗口的事件文案（issue #11、#13）。
  it("质疑成功：质疑者是自己是「你」，被质疑者用昵称", () => {
    const success: MatchEvent = {
      type: "challenged",
      challengerId: "p2",
      accusedId: "p1",
      success: true,
    };
    expect(describeEvent(success, nicknames, "p2")).toBe(
      "你 质疑了 阿明，质疑成功",
    );
    expect(describeEvent(success, nicknames, "p1")).toBe(
      "小丽 质疑了 你，质疑成功",
    );
  });

  it("质疑失败：成败说法跟随事件，双方按人称替换", () => {
    const failure: MatchEvent = {
      type: "challenged",
      challengerId: "p1",
      accusedId: "p2",
      success: false,
    };
    expect(describeEvent(failure, nicknames, "p2")).toBe(
      "阿明 质疑了 你，质疑失败",
    );
    expect(describeEvent(failure, nicknames, "p1")).toBe(
      "你 质疑了 小丽，质疑失败",
    );
  });

  it("质疑双方都是别人：都用昵称", () => {
    const event: MatchEvent = {
      type: "challenged",
      challengerId: "p1",
      accusedId: "p2",
      success: true,
    };
    expect(describeEvent(event, nicknames, "p1")).toBe(
      "你 质疑了 小丽，质疑成功",
    );
  });

  it("+4 被收回：谁收回、当前颜色恢复成什么，自己称「你」", () => {
    const other: MatchEvent = {
      type: "wild_draw_four_returned",
      playerId: "p1",
      color: "red",
    };
    const me: MatchEvent = {
      type: "wild_draw_four_returned",
      playerId: "p2",
      color: "blue",
    };
    expect(describeEvent(other, nicknames, "p2")).toBe(
      "阿明 收回了 +4，当前颜色恢复为 红色",
    );
    expect(describeEvent(me, nicknames, "p2")).toBe(
      "你 收回了 +4，当前颜色恢复为 蓝色",
    );
  });

  it("报 UNO：自己和别人两种人称", () => {
    const other: MatchEvent = { type: "uno_called", playerId: "p1" };
    const me: MatchEvent = { type: "uno_called", playerId: "p2" };
    expect(describeEvent(other, nicknames, "p2")).toBe("阿明 报了 UNO");
    expect(describeEvent(me, nicknames, "p2")).toBe("你 报了 UNO");
  });

  it("抓 UNO 成功：谁抓到谁没报，双方按人称替换", () => {
    const otherVsOther: MatchEvent = {
      type: "uno_caught",
      playerId: "p1",
      byPlayerId: "p2",
    };
    const caughtMe: MatchEvent = {
      type: "uno_caught",
      playerId: "p2",
      byPlayerId: "p1",
    };
    const caughtByOther: MatchEvent = {
      type: "uno_caught",
      playerId: "p2",
      byPlayerId: "p1",
    };
    expect(describeEvent(otherVsOther, nicknames, "p2")).toBe(
      "你 抓到 阿明 没报 UNO",
    );
    expect(describeEvent(caughtMe, nicknames, "p1")).toBe(
      "你 抓到 小丽 没报 UNO",
    );
    expect(describeEvent(caughtByOther, nicknames, "p2")).toBe(
      "阿明 抓到 你 没报 UNO",
    );
  });

  it("抓 UNO 抓错：谁想抓谁（昵称与「的」之间留空格），对方已报过没有惩罚", () => {
    const other: MatchEvent = {
      type: "uno_catch_failed",
      byPlayerId: "p1",
      targetPlayerId: "p2",
    };
    const me: MatchEvent = {
      type: "uno_catch_failed",
      byPlayerId: "p2",
      targetPlayerId: "p1",
    };
    expect(describeEvent(other, nicknames, "p2")).toBe(
      "阿明 想抓 你 的 UNO，但对方已经报过了",
    );
    expect(describeEvent(me, nicknames, "p2")).toBe(
      "你 想抓 阿明 的 UNO，但对方已经报过了",
    );
  });

  it("7 换牌：谁和谁交换了手牌，自己称「你」", () => {
    const meSwap: MatchEvent = {
      type: "hands_swapped",
      playerId: "p2",
      targetPlayerId: "p1",
    };
    const othersSwap: MatchEvent = {
      type: "hands_swapped",
      playerId: "p1",
      targetPlayerId: "p2",
    };
    expect(describeEvent(meSwap, nicknames, "p2")).toBe(
      "你 和 阿明 交换了手牌",
    );
    // 双方都是别人：收视图的玩家不在事件里（p3），两边都用昵称
    expect(describeEvent(othersSwap, nicknames, "p3")).toBe(
      "阿明 和 小丽 交换了手牌",
    );
  });

  it("0 轮换：所有玩家按出牌方向轮换了手牌，方向只说「正向」「反向」", () => {
    const forward: MatchEvent = { type: "hands_rotated", direction: "forward" };
    const backward: MatchEvent = {
      type: "hands_rotated",
      direction: "backward",
    };
    expect(describeEvent(forward, nicknames, "p1")).toBe(
      "所有玩家按正向轮换了手牌",
    );
    expect(describeEvent(backward, nicknames, "p1")).toBe(
      "所有玩家按反向轮换了手牌",
    );
  });

  it("不认识的事件类型：返回通用提示「对局继续」，不抛错", () => {
    // 之后规则线会新增事件类型；协议宽松解码下旧客户端可能直接收到它们。
    const unknown = {
      type: "hypothetical_swap",
      playerId: "p1",
    } as unknown as MatchEvent;
    expect(describeEvent(unknown, nicknames, "p1")).toBe("对局继续");
  });

  // 叠加（issue #14，前端修复五）：+2/+4 走叠加动作（stack）时事件带
  // stacked 与落地后的累计张数，文案直接用事件字段，不依赖此刻视图里
  // 有没有待摸数（跳牌开启时叠加的 +2 先开响应窗口，视图里没有 pendingDraw）。
  it("叠加 +2：事件带 stacked 与累计张数，自己称「你」", () => {
    const stack: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: redDrawTwo,
      stacked: true,
      drawCount: 4,
    };
    expect(describeEvent(stack, nicknames, "p2")).toBe(
      "阿明 叠加 +2，累计要摸 4 张",
    );
    expect(describeEvent({ ...stack, drawCount: 6 }, nicknames, "p2")).toBe(
      "阿明 叠加 +2，累计要摸 6 张",
    );
    expect(describeEvent({ ...stack, drawCount: 6 }, nicknames, "p1")).toBe(
      "你 叠加 +2，累计要摸 6 张",
    );
  });

  it("叠加 +4：落地时（选色之前）就带累计张数", () => {
    const stackedFour: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: { id: "wild_draw_four-1", kind: "wild_draw_four" },
      stacked: true,
      drawCount: 6,
    };
    expect(describeEvent(stackedFour, nicknames, "p2")).toBe(
      "阿明 叠加 +4，累计要摸 6 张",
    );
  });

  it("链头那张普通打出的 +2（没有叠加字段）：按普通打出的文案", () => {
    const play: MatchEvent = {
      type: "played",
      playerId: "p1",
      card: redDrawTwo,
    };
    expect(describeEvent(play, nicknames, "p2")).toBe("阿明 打出了 红色 +2");
  });
});
