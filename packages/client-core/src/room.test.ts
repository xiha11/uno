import { describe, expect, it } from "vitest";
import type { ErrorMessage, MatchEvent, RoomSnapshot } from "@uno/shared";
import { createUnoClient } from "./client.js";
import { createRoomClient } from "./room.js";
import type { CredentialStorage } from "./storage.js";
import { createFakeClock, FakeTransport } from "./testing.js";

// 测试用假存储：内存里记一个凭据值。
function createMemoryCredentialStorage(): CredentialStorage {
  let value: string | undefined;
  return {
    read: () => value,
    write(next) {
      value = next;
    },
    clear() {
      value = undefined;
    },
  };
}

// 大厅快照样本：字段值来自「服务器实际下发什么」的协议测试（rooms.test.ts）。
function lobbySnapshot(): RoomSnapshot {
  return {
    roomCode: "AB2D",
    state: "lobby",
    hostPlayerId: "p1",
    seats: [{ playerId: "p1", nickname: "阿明", isAi: false, connected: true }],
    houseRules: { stacking: false, sevenZero: false, jumpIn: false },
    you: { playerId: "p1" },
  };
}

function setup() {
  const clock = createFakeClock();
  const transport = new FakeTransport(clock);
  const client = createUnoClient({
    transport,
    clock,
    backoff: { random: () => 1 },
  });
  const credentialStorage = createMemoryCredentialStorage();
  const rooms = createRoomClient({ client, credentialStorage });
  client.start();
  transport.fireOpen();
  return { transport, client, rooms, credentialStorage };
}

describe("房间动作", () => {
  it("建房发出 create_room，昵称省略时消息里没有 nickname 字段", () => {
    const { transport, rooms } = setup();
    rooms.createRoom("阿明");
    expect(transport.sent).toEqual([
      '{"type":"create_room","nickname":"阿明"}',
    ]);

    const anonymous = setup();
    anonymous.rooms.createRoom();
    expect(anonymous.transport.sent).toEqual(['{"type":"create_room"}']);
  });

  it("加入发出 join_room，房间码原样发出（归一化是界面和服务器的职责）", () => {
    const { transport, rooms } = setup();
    rooms.joinRoom("ab2d", "小蓝");
    expect(transport.sent).toEqual([
      '{"type":"join_room","roomCode":"ab2d","nickname":"小蓝"}',
    ]);
  });

  it("移出座位发出 remove_seat，带上目标 playerId", () => {
    const { transport, rooms } = setup();
    rooms.removeSeat("p3");
    expect(transport.sent).toEqual(['{"type":"remove_seat","playerId":"p3"}']);
  });

  it("添加 AI 发出 add_ai，开始对局发出 start_match", () => {
    const { transport, rooms } = setup();
    rooms.addAi();
    expect(transport.sent).toEqual(['{"type":"add_ai"}']);

    rooms.startMatch();
    expect(transport.sent).toEqual([
      '{"type":"add_ai"}',
      '{"type":"start_match"}',
    ]);
  });

  it("再来一局发出 rematch（不带其它字段）", () => {
    const { transport, rooms } = setup();
    rooms.rematch();
    expect(transport.sent).toEqual(['{"type":"rematch"}']);
  });

  it("未连接时建房和加入的消息被丢弃", () => {
    const clock = createFakeClock();
    const transport = new FakeTransport(clock);
    const client = createUnoClient({
      transport,
      clock,
      backoff: { random: () => 1 },
    });
    const rooms = createRoomClient({
      client,
      credentialStorage: createMemoryCredentialStorage(),
    });
    client.start();
    rooms.createRoom("阿明");
    rooms.joinRoom("AB2D", "小蓝");
    expect(transport.sent).toEqual([]);
  });
});

describe("对局动作", () => {
  it("出牌、摸牌、打出摸到的牌、保留分别发出对应的四个消息", () => {
    const { transport, rooms } = setup();
    rooms.play("red-5-1");
    rooms.draw();
    rooms.playDrawn("blue-7-2");
    rooms.keepDrawn();
    expect(transport.sent).toEqual([
      '{"type":"play","cardId":"red-5-1"}',
      '{"type":"draw"}',
      '{"type":"play_drawn","cardId":"blue-7-2"}',
      '{"type":"keep_drawn"}',
    ]);
  });

  it("质疑发出 challenge", () => {
    const { transport, rooms } = setup();
    rooms.challenge();
    expect(transport.sent).toEqual(['{"type":"challenge"}']);
  });

  it("选颜色发出 choose_color，接受摸牌发出 accept_draw", () => {
    const { transport, rooms } = setup();
    rooms.chooseColor("green");
    rooms.acceptDraw();
    expect(transport.sent).toEqual([
      '{"type":"choose_color","color":"green"}',
      '{"type":"accept_draw"}',
    ]);
  });

  it("未连接时对局动作的消息被丢弃", () => {
    const clock = createFakeClock();
    const transport = new FakeTransport(clock);
    const client = createUnoClient({
      transport,
      clock,
      backoff: { random: () => 1 },
    });
    const rooms = createRoomClient({
      client,
      credentialStorage: createMemoryCredentialStorage(),
    });
    client.start();

    rooms.play("red-5-1");
    rooms.draw();
    rooms.playDrawn("blue-7-2");
    rooms.keepDrawn();
    expect(transport.sent).toEqual([]);
  });
});

describe("对局事件", () => {
  // 事件样本：形状来自 shared 的 MatchEvent（played 带整张牌，drew 只带张数）。
  const playedRed5 = {
    type: "played",
    playerId: "p1",
    card: { id: "red-5-1", kind: "number", color: "red", value: 5 },
  };
  const drewOne = { type: "drew", playerId: "p2", count: 1 };
  const matchStarted = {
    type: "match_started",
    openingCard: { id: "blue-3-1", kind: "number", color: "blue", value: 3 },
    direction: "forward",
  };

  // 带或不带 events 字段的快照消息文本
  function snapshotText(events: unknown[] | undefined): string {
    const room = {
      roomCode: "AB2D",
      state: "match",
      hostPlayerId: "p1",
      seats: [
        { playerId: "p1", nickname: "阿明", isAi: false, connected: true },
      ],
      houseRules: { stacking: false, sevenZero: false, jumpIn: false },
      you: { playerId: "p1" },
    };
    return events === undefined
      ? `{"type":"room_snapshot","room":${JSON.stringify(room)}}`
      : `{"type":"room_snapshot","room":${JSON.stringify(room)},"events":${JSON.stringify(events)}}`;
  }

  it("收到带 events 的快照后事件被保存并通知订阅者", () => {
    const { transport, rooms } = setup();
    const batches: MatchEvent[][] = [];
    rooms.onMatchEvents((events) => batches.push(events));

    transport.fireText(snapshotText([playedRed5]));
    expect(rooms.getMatchEvents()).toEqual([playedRed5]);
    expect(batches).toEqual([[playedRed5]]);
  });

  it("多次快照的事件按发生顺序累积，每次通知累积后的完整列表", () => {
    const { transport, rooms } = setup();
    const batches: MatchEvent[][] = [];
    rooms.onMatchEvents((events) => batches.push(events));

    transport.fireText(snapshotText([playedRed5]));
    transport.fireText(snapshotText([drewOne]));
    expect(rooms.getMatchEvents()).toEqual([playedRed5, drewOne]);
    expect(batches).toEqual([[playedRed5], [playedRed5, drewOne]]);
  });

  it("快照没有 events 字段时不保存也不通知", () => {
    const { transport, rooms } = setup();
    const batches: MatchEvent[][] = [];
    rooms.onMatchEvents((events) => batches.push(events));

    transport.fireText(snapshotText([playedRed5]));
    transport.fireText(snapshotText(undefined));
    expect(rooms.getMatchEvents()).toEqual([playedRed5]);
    expect(batches).toHaveLength(1);
  });

  it("事件批次里带开局事件（新对局开始）时，旧对局的事件被清掉", () => {
    const { transport, rooms } = setup();
    transport.fireText(snapshotText([playedRed5, drewOne]));

    transport.fireText(snapshotText([matchStarted]));
    expect(rooms.getMatchEvents()).toEqual([matchStarted]);
  });

  it("离开房间和被移出后事件被清空", () => {
    const { transport, rooms } = setup();
    transport.fireText(snapshotText([playedRed5]));
    rooms.leaveRoom();
    expect(rooms.getMatchEvents()).toEqual([]);

    transport.fireText(snapshotText([playedRed5]));
    transport.fireText('{"type":"kicked"}');
    expect(rooms.getMatchEvents()).toEqual([]);
  });
});

describe("凭据与房间状态", () => {
  it("收到 room_joined 后凭据写入存储", () => {
    const { transport, credentialStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    expect(credentialStorage.read()).toBe("cred-1");
  });

  it("收到 room_snapshot 后状态更新，订阅者被通知；不在房间里时是 undefined", () => {
    const { transport, rooms } = setup();
    const updates: Array<RoomSnapshot | undefined> = [];
    const unsubscribe = rooms.onRoomChange((room) => updates.push(room));
    expect(rooms.getRoom()).toBeUndefined();
    transport.fireText(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    expect(rooms.getRoom()).toEqual(lobbySnapshot());
    expect(updates).toEqual([lobbySnapshot()]);
    unsubscribe();
    transport.fireText(
      '{"type":"room_snapshot","room":{"roomCode":"ZZZZ","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    expect(rooms.getRoom()?.roomCode).toBe("ZZZZ");
    expect(updates).toHaveLength(1);
  });

  it("离开时发出 leave_room、凭据被清除、房间状态被清空并通知订阅者", () => {
    const { transport, rooms, credentialStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    const updates: Array<RoomSnapshot | undefined> = [];
    rooms.onRoomChange((room) => updates.push(room));

    rooms.leaveRoom();
    expect(transport.sent).toEqual(['{"type":"leave_room"}']);
    expect(credentialStorage.read()).toBeUndefined();
    expect(rooms.getRoom()).toBeUndefined();
    expect(updates).toEqual([undefined]);
  });

  it("未连接时离开不发消息，但凭据和房间状态仍然被清除", () => {
    const { transport, rooms, credentialStorage, client } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    transport.fireClose();
    expect(client.getStatus()).not.toBe("connected");

    rooms.leaveRoom();
    expect(transport.sent).toEqual([]);
    expect(credentialStorage.read()).toBeUndefined();
    expect(rooms.getRoom()).toBeUndefined();
  });

  it("被移出时收到 kicked，凭据被清除、房间状态被清空并通知订阅者", () => {
    const { transport, rooms, credentialStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    expect(credentialStorage.read()).toBe("cred-1");
    const updates: Array<RoomSnapshot | undefined> = [];
    rooms.onRoomChange((room) => updates.push(room));
    const kicks: Array<undefined> = [];
    rooms.onKicked(() => kicks.push(undefined));

    transport.fireText('{"type":"kicked"}');
    expect(credentialStorage.read()).toBeUndefined();
    expect(rooms.getRoom()).toBeUndefined();
    expect(updates).toEqual([undefined]);
    expect(kicks).toHaveLength(1);
  });
});

describe("重连后的过渡行为", () => {
  it("重连成功后凭据和房间状态被清除，订阅者和丢失通道都被通知", () => {
    const { transport, rooms, credentialStorage, client } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    const updates: Array<RoomSnapshot | undefined> = [];
    rooms.onRoomChange((room) => updates.push(room));
    const losses: Array<undefined> = [];
    rooms.onRoomLost(() => losses.push(undefined));

    transport.fireClose();
    expect(client.getStatus()).toBe("reconnecting");
    transport.fireOpen();
    expect(client.getStatus()).toBe("connected");
    expect(credentialStorage.read()).toBeUndefined();
    expect(rooms.getRoom()).toBeUndefined();
    expect(updates).toEqual([undefined]);
    expect(losses).toHaveLength(1);
  });

  it("首次连接成功后写入的凭据保留（重连清理只在断线重连时发生）", () => {
    const { transport, rooms, credentialStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    expect(credentialStorage.read()).toBe("cred-1");
    expect(rooms.getRoom()).toBeUndefined();
  });

  it("重连成功但手里没有房间状态时，不动凭据也不通知丢失通道", () => {
    const { transport, rooms, credentialStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    const losses: Array<undefined> = [];
    rooms.onRoomLost(() => losses.push(undefined));

    transport.fireClose();
    transport.fireOpen();
    expect(credentialStorage.read()).toBe("cred-1");
    expect(losses).toHaveLength(0);
  });
});

describe("错误消息", () => {
  it("收到 error 时订阅者拿到完整消息（码和中文说明）", () => {
    const { transport, rooms } = setup();
    const errors: ErrorMessage[] = [];
    rooms.onError((error) => errors.push(error));
    transport.fireText(
      '{"type":"error","code":"room_not_found","message":"房间码不存在，请检查后重试"}',
    );
    expect(errors).toEqual([
      {
        type: "error",
        code: "room_not_found",
        message: "房间码不存在，请检查后重试",
      },
    ]);
  });

  it("room_expired 是房间终结通知，不进通用错误通道", () => {
    const { transport, rooms } = setup();
    const errors: ErrorMessage[] = [];
    rooms.onError((error) => errors.push(error));
    transport.fireText(
      '{"type":"error","code":"room_expired","message":"房间因长时间空闲已关闭"}',
    );
    expect(errors).toEqual([]);
  });
});

describe("房间过期", () => {
  it("收到 room_expired 后凭据被清除、房间状态被清空并通知订阅者，过期通道也被通知", () => {
    const { transport, rooms, credentialStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    expect(credentialStorage.read()).toBe("cred-1");
    const updates: Array<RoomSnapshot | undefined> = [];
    rooms.onRoomChange((room) => updates.push(room));
    const expirations: Array<undefined> = [];
    rooms.onRoomExpired(() => expirations.push(undefined));

    transport.fireText(
      '{"type":"error","code":"room_expired","message":"房间因长时间空闲已关闭"}',
    );
    expect(credentialStorage.read()).toBeUndefined();
    expect(rooms.getRoom()).toBeUndefined();
    expect(updates).toEqual([undefined]);
    expect(expirations).toHaveLength(1);
  });
});
