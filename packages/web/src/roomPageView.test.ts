import { describe, expect, it } from "vitest";
import type {
  MatchOutcome,
  MatchView,
  RoomLinkState,
  RoomSnapshot,
} from "@uno/client-core";
import { emptyRoomView, roomPageView } from "./roomPageView";

// 房间快照样本：字段值来自「服务器实际下发什么」的协议测试（rooms.test.ts）。
function room(overrides: Partial<RoomSnapshot>): RoomSnapshot {
  return {
    roomCode: "AB2D",
    state: "lobby",
    hostPlayerId: "p1",
    seats: [
      {
        playerId: "p1",
        nickname: "阿明",
        isAi: false,
        connected: true,
        takeover: false,
      },
    ],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    you: { playerId: "p1" },
    ...overrides,
  };
}

// 对局视图样本：只要 phase 和 result 参与「渲染哪一态」的判断。
function matchView(overrides: Partial<MatchView>): MatchView {
  return {
    phase: "awaiting_play",
    currentPlayerId: "p1",
    direction: "forward",
    currentColor: "red",
    discardTop: { id: "red-5-1", kind: "number", color: "red", value: 5 },
    drawPileCount: 40,
    hand: [],
    players: [
      { playerId: "p1", isAi: false, handCount: 0 },
      { playerId: "p2", isAi: true, handCount: 7 },
    ],
    legalActions: [],
    ...overrides,
  };
}

const outcome: MatchOutcome = {
  winnerId: "p1",
  rankings: [
    { playerId: "p1", handCount: 0 },
    { playerId: "p2", handCount: 7 },
  ],
};

describe("房间页渲染哪一态", () => {
  it("大厅状态渲染大厅", () => {
    expect(roomPageView(room({ state: "lobby" }))).toBe("lobby");
  });

  it("对局中状态渲染牌桌，对局数据还没到也渲染牌桌（页面显示等待提示）", () => {
    expect(roomPageView(room({ state: "match" }))).toBe("match");
    expect(roomPageView(room({ state: "match", match: matchView({}) }))).toBe(
      "match",
    );
  });

  it("结算状态且结算数据到了：渲染结算页", () => {
    const snapshot = room({
      state: "result",
      match: matchView({ phase: "finished", result: outcome }),
    });
    expect(roomPageView(snapshot)).toBe("result");
  });

  it("结算状态但结算数据还没到（协议宽松解码的兜底）：按对局中处理", () => {
    expect(roomPageView(room({ state: "result" }))).toBe("match");
    const withoutOutcome = room({
      state: "result",
      match: matchView({ phase: "finished" }),
    });
    expect(roomPageView(withoutOutcome)).toBe("match");
  });
});

describe("房间页没有房间快照时显示什么", () => {
  it("有持久化房间和凭据、连接还没建立：正在回到座位（等凭据重连的结果）", () => {
    expect(
      emptyRoomView({
        persistedRoom: room({}),
        credential: "cred-1",
        linkState: "offline",
      }),
    ).toBe("resuming_seat");
  });

  it("无持久化房间、连接还没建立：未进入房间", () => {
    expect(
      emptyRoomView({
        persistedRoom: undefined,
        credential: "cred-1",
        linkState: "offline",
      }),
    ).toBe("no_room");
  });

  it("有房间无凭据（被移出或过期后凭据已清）：未进入房间", () => {
    expect(
      emptyRoomView({
        persistedRoom: room({}),
        credential: undefined,
        linkState: "offline",
      }),
    ).toBe("no_room");
  });

  it("已连接时不算回到座位（重连已有结果）：未进入房间", () => {
    expect(
      emptyRoomView({
        persistedRoom: room({}),
        credential: "cred-1",
        linkState: "connected",
      }),
    ).toBe("no_room");
  });

  it("重连中、等快照中同样按回到座位显示", () => {
    const input = {
      persistedRoom: room({}),
      credential: "cred-1",
    };
    for (const linkState of ["reconnecting", "resuming"] as RoomLinkState[]) {
      expect(emptyRoomView({ ...input, linkState })).toBe("resuming_seat");
    }
  });
});
