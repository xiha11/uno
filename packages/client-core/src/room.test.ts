import { describe, expect, it } from "vitest";
import type { ErrorMessage, MatchEvent, RoomSnapshot } from "@uno/shared";
import { createUnoClient } from "./client.js";
import {
  createRoomClient,
  shouldReconnect,
  type RoomLinkState,
} from "./room.js";
import type { CredentialStorage, RoomStorage } from "./storage.js";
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

// 测试用假房间存储：内存里记一份房间快照。
function createMemoryRoomStorage(): RoomStorage {
  let value: RoomSnapshot | undefined;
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
  };
}

function setup(startAt = 0) {
  const clock = createFakeClock(startAt);
  const transport = new FakeTransport(clock);
  const client = createUnoClient({
    transport,
    clock,
    backoff: { random: () => 1 },
  });
  const credentialStorage = createMemoryCredentialStorage();
  const roomStorage = createMemoryRoomStorage();
  const rooms = createRoomClient({
    client,
    credentialStorage,
    roomStorage,
    clock,
  });
  client.start();
  transport.fireOpen();
  return { clock, transport, client, rooms, credentialStorage, roomStorage };
}

/** 带时间字段的快照消息：serverTime/turnDeadline/windowDeadline 在消息上、不在 room 里 */
function timeSnapshotText(time: {
  serverTime?: number;
  turnDeadline?: number | null;
  windowDeadline?: number | null;
}): string {
  let text = `{"type":"room_snapshot","room":${JSON.stringify(lobbySnapshot())}`;
  if (time.serverTime !== undefined) {
    text += `,"serverTime":${JSON.stringify(time.serverTime)}`;
  }
  if (time.turnDeadline !== undefined) {
    text += `,"turnDeadline":${JSON.stringify(time.turnDeadline)}`;
  }
  if (time.windowDeadline !== undefined) {
    text += `,"windowDeadline":${JSON.stringify(time.windowDeadline)}`;
  }
  return `${text}}`;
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
  it("submit 原样发出出牌、摸牌、打出摸到的牌、保留的四个消息", () => {
    const { transport, rooms } = setup();
    rooms.submit({ type: "play", cardId: "red-5-1" });
    rooms.submit({ type: "draw" });
    rooms.submit({ type: "play_drawn", cardId: "blue-7-2" });
    rooms.submit({ type: "keep_drawn" });
    expect(transport.sent).toEqual([
      '{"type":"play","cardId":"red-5-1"}',
      '{"type":"draw"}',
      '{"type":"play_drawn","cardId":"blue-7-2"}',
      '{"type":"keep_drawn"}',
    ]);
  });

  it("submit 原样发出质疑", () => {
    const { transport, rooms } = setup();
    rooms.submit({ type: "challenge" });
    expect(transport.sent).toEqual(['{"type":"challenge"}']);
  });

  it("submit 原样发出叠加，带上 cardId", () => {
    const { transport, rooms } = setup();
    rooms.submit({ type: "stack", cardId: "green-draw_two-2" });
    expect(transport.sent).toEqual([
      '{"type":"stack","cardId":"green-draw_two-2"}',
    ]);
  });

  it("submit 原样发出选颜色和接受摸牌", () => {
    const { transport, rooms } = setup();
    rooms.submit({ type: "choose_color", color: "green" });
    rooms.submit({ type: "accept_draw" });
    expect(transport.sent).toEqual([
      '{"type":"choose_color","color":"green"}',
      '{"type":"accept_draw"}',
    ]);
  });

  it("submit 原样发出报 UNO、抓 UNO、选换牌对象的三个消息", () => {
    const { transport, rooms } = setup();
    rooms.submit({ type: "call_uno" });
    rooms.submit({ type: "catch_uno", targetPlayerId: "p2" });
    rooms.submit({ type: "choose_swap_target", targetPlayerId: "p3" });
    expect(transport.sent).toEqual([
      '{"type":"call_uno"}',
      '{"type":"catch_uno","targetPlayerId":"p2"}',
      '{"type":"choose_swap_target","targetPlayerId":"p3"}',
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

    rooms.submit({ type: "play", cardId: "red-5-1" });
    rooms.submit({ type: "draw" });
    rooms.submit({ type: "play_drawn", cardId: "blue-7-2" });
    rooms.submit({ type: "keep_drawn" });
    rooms.submit({ type: "stack", cardId: "green-draw_two-2" });
    rooms.submit({ type: "call_uno" });
    rooms.submit({ type: "catch_uno", targetPlayerId: "p2" });
    rooms.submit({ type: "choose_swap_target", targetPlayerId: "p3" });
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
    transport.fireText('{"type":"kicked","reason":"removed"}');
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
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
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
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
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
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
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
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
    expect(credentialStorage.read()).toBe("cred-1");
    const updates: Array<RoomSnapshot | undefined> = [];
    rooms.onRoomChange((room) => updates.push(room));
    const kicks: Array<"removed" | "replaced"> = [];
    rooms.onKicked((reason) => kicks.push(reason));

    transport.fireText('{"type":"kicked","reason":"removed"}');
    expect(credentialStorage.read()).toBeUndefined();
    expect(rooms.getRoom()).toBeUndefined();
    expect(updates).toEqual([undefined]);
    expect(kicks).toEqual(["removed"]);
  });
});

describe("凭据重连与连接状态", () => {
  // 大厅快照消息文本：字段值来自「服务器实际下发什么」的协议测试（rooms.test.ts）
  const lobbyText = `{"type":"room_snapshot","room":${JSON.stringify(lobbySnapshot())}}`;

  // 用同一份存储另起一个会话：模拟刷新（内存状态清空、持久化保留）
  function reattach(previous: {
    credentialStorage: CredentialStorage;
    roomStorage: RoomStorage;
  }) {
    const { credentialStorage, roomStorage } = previous;
    const clock = createFakeClock();
    const transport = new FakeTransport(clock);
    const client = createUnoClient({
      transport,
      clock,
      backoff: { random: () => 1 },
    });
    const rooms = createRoomClient({
      client,
      credentialStorage,
      roomStorage,
      clock,
    });
    client.start();
    transport.fireOpen();
    return { clock, transport, client, rooms, credentialStorage, roomStorage };
  }

  it("刷新后连接建立：持久化的房间和凭据都在，发出 reconnect 并进入回到座位状态", () => {
    const first = setup();
    first.transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    first.transport.fireText(lobbyText);

    const second = reattach(first);
    expect(second.rooms.getRoom()).toBeUndefined(); // 内存状态随刷新清空
    expect(second.transport.sent).toEqual([
      '{"type":"reconnect","credential":"cred-1"}',
    ]);
    expect(second.rooms.getLinkState()).toBe("resuming");
  });

  it("连接建立时本地没有房间也不发 reconnect，状态是已连接", () => {
    const { transport, rooms } = setup();
    expect(transport.sent).toEqual([]);
    expect(rooms.getLinkState()).toBe("connected");
  });

  it("只有凭据没有房间时不发 reconnect，凭据保留、不通知房间丢失", () => {
    const first = setup();
    first.transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    const losses: Array<undefined> = [];

    const second = reattach(first);
    second.rooms.onRoomLost(() => losses.push(undefined));
    expect(second.transport.sent).toEqual([]);
    expect(second.rooms.getLinkState()).toBe("connected");
    expect(second.credentialStorage.read()).toBe("cred-1");
    expect(losses).toHaveLength(0);
  });

  it("主动离开后重新连上也不发 reconnect（凭据已被离开清掉）", () => {
    const { transport, rooms } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(lobbyText);
    rooms.leaveRoom();
    expect(transport.sent).toEqual(['{"type":"leave_room"}']);

    transport.fireClose();
    transport.fireOpen();
    expect(transport.sent).toEqual(['{"type":"leave_room"}']); // 没有补发 reconnect
    expect(rooms.getLinkState()).toBe("connected");
  });

  it("reconnect 后收到 room_joined 和快照：房间找回、快照被采纳、状态回到已连接", () => {
    const first = setup();
    first.transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    first.transport.fireText(lobbyText);
    const second = reattach(first);
    const states: RoomLinkState[] = [];
    second.rooms.onLinkStateChange((state) => states.push(state));

    second.transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    second.transport.fireText(lobbyText);
    expect(second.rooms.getRoom()).toEqual(lobbySnapshot());
    expect(second.rooms.getLinkState()).toBe("connected");
    expect(states).toEqual(["connected"]);
  });

  it("reconnect 后收到 room_not_found：房间和凭据清空、通知房间丢失、不进通用错误通道", () => {
    const first = setup();
    first.transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    first.transport.fireText(lobbyText);
    const second = reattach(first);
    const losses: Array<undefined> = [];
    second.rooms.onRoomLost(() => losses.push(undefined));
    const errors: ErrorMessage[] = [];
    second.rooms.onError((error) => errors.push(error));

    second.transport.fireText(
      '{"type":"error","code":"room_not_found","message":"你已不在房间中"}',
    );
    expect(second.rooms.getRoom()).toBeUndefined();
    expect(second.credentialStorage.read()).toBeUndefined();
    expect(second.roomStorage.read()).toBeUndefined();
    expect(losses).toHaveLength(1);
    expect(errors).toEqual([]);
    expect(second.rooms.getLinkState()).toBe("connected");
  });

  it("reconnect 后房间已过期：房间清空、过期通道被通知、状态回到已连接", () => {
    const first = setup();
    first.transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    first.transport.fireText(lobbyText);
    const second = reattach(first);
    const expirations: Array<undefined> = [];
    second.rooms.onRoomExpired(() => expirations.push(undefined));

    second.transport.fireText(
      '{"type":"error","code":"room_expired","message":"房间因长时间空闲已关闭"}',
    );
    expect(second.rooms.getRoom()).toBeUndefined();
    expect(second.credentialStorage.read()).toBeUndefined();
    expect(expirations).toHaveLength(1);
    expect(second.rooms.getLinkState()).toBe("connected");
  });

  it("连接断开状态是重连中；重新连上并发出 reconnect 后是回到座位中；快照到达后是已连接", () => {
    const { transport, rooms } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(lobbyText);
    const states: RoomLinkState[] = [];
    rooms.onLinkStateChange((state) => states.push(state));

    transport.fireClose();
    expect(rooms.getLinkState()).toBe("reconnecting");
    transport.fireOpen();
    expect(transport.sent).toEqual([
      '{"type":"reconnect","credential":"cred-1"}',
    ]);
    expect(rooms.getLinkState()).toBe("resuming");
    expect(rooms.getRoom()).toEqual(lobbySnapshot()); // 等快照期间保留旧状态
    transport.fireText(lobbyText);
    expect(rooms.getLinkState()).toBe("connected");
    expect(states).toEqual(["reconnecting", "resuming", "connected"]);
  });

  it("被挤下线（replaced）：回调带上原因，房间、凭据与持久化的房间都清掉", () => {
    const { transport, rooms, credentialStorage, roomStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(lobbyText);
    const kicks: Array<"removed" | "replaced"> = [];
    rooms.onKicked((reason) => kicks.push(reason));

    transport.fireText('{"type":"kicked","reason":"replaced"}');
    expect(kicks).toEqual(["replaced"]);
    expect(rooms.getRoom()).toBeUndefined();
    expect(credentialStorage.read()).toBeUndefined();
    expect(roomStorage.read()).toBeUndefined();
  });

  it("主动离开后持久化的房间和凭据都清掉", () => {
    const { transport, rooms, credentialStorage, roomStorage } = setup();
    transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    transport.fireText(lobbyText);
    expect(roomStorage.read()).toEqual(lobbySnapshot());

    rooms.leaveRoom();
    expect(credentialStorage.read()).toBeUndefined();
    expect(roomStorage.read()).toBeUndefined();
  });
});

describe("shouldReconnect", () => {
  it("本地有房间和凭据、且不是主动离开过才发 reconnect", () => {
    expect(
      shouldReconnect({
        room: lobbySnapshot(),
        credential: "cred-1",
        detached: false,
      }),
    ).toBe(true);
    expect(
      shouldReconnect({
        room: lobbySnapshot(),
        credential: undefined,
        detached: false,
      }),
    ).toBe(false);
    expect(
      shouldReconnect({
        room: undefined,
        credential: "cred-1",
        detached: false,
      }),
    ).toBe(false);
    expect(
      shouldReconnect({
        room: lobbySnapshot(),
        credential: "cred-1",
        detached: true,
      }),
    ).toBe(false);
  });
});

describe("主动离开后的迟到快照", () => {
  // 对局中离开：服务器按「断线离场」处理，处理 leave_room 前发出的最后一份
  // 快照（例如自己的 accept_draw 触发的广播）可能在客户端离开之后才到达。
  // 迟到的快照不能把已离开的房间放回来——否则之后一次普通的断线重连会被
  // 误判成「房间丢失」，首页出现「网络已重新连上，但你已不在房间中」。
  const snapshotText =
    '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}';

  function joinAndLeave() {
    const session = setup();
    session.transport.fireText('{"type":"room_joined","credential":"cred-1"}');
    session.transport.fireText(snapshotText);
    expect(session.rooms.getRoom()).toBeDefined();
    session.rooms.leaveRoom();
    expect(session.rooms.getRoom()).toBeUndefined();
    return session;
  }

  it("离开后到达的迟到快照被忽略：房间状态不会被放回来", () => {
    const { transport, rooms } = joinAndLeave();
    const updates: Array<RoomSnapshot | undefined> = [];
    rooms.onRoomChange((room) => updates.push(room));

    transport.fireText(snapshotText);
    expect(rooms.getRoom()).toBeUndefined();
    expect(updates).toEqual([]);
  });

  it("主动离开之后重连成功，不通知房间丢失（首页不出现「网络已重新连上，但你已不在房间中」）", () => {
    const { transport, rooms } = joinAndLeave();
    transport.fireText(snapshotText); // 迟到的快照
    const losses: Array<undefined> = [];
    rooms.onRoomLost(() => losses.push(undefined));

    transport.fireClose();
    transport.fireOpen();
    expect(rooms.getRoom()).toBeUndefined();
    expect(losses).toHaveLength(0);
  });

  it("离开后重新建房或加入：room_joined 之后快照照常被采纳", () => {
    const { transport, rooms } = joinAndLeave();
    transport.fireText('{"type":"room_joined","credential":"cred-2"}');
    transport.fireText(snapshotText);
    expect(rooms.getRoom()).toBeDefined();
    expect(rooms.getRoom()?.roomCode).toBe("AB2D");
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
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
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

describe("回合计时", () => {
  it("收到带 serverTime 和 turnDeadline 的快照后，截止时间被保存并通知订阅者", () => {
    const { transport, rooms } = setup();
    const seen: Array<number | null> = [];
    rooms.onTurnTick((remainingMs) => seen.push(remainingMs));

    // 本地时钟从 0 开始，serverTime 200_000 → 偏移估计 200_000，
    // 剩余 = 230_000 − 200_000 = 30_000（serverTime 经时钟同步保存，从这里可观察）
    transport.fireText(
      timeSnapshotText({
        serverTime: 200_000,
        turnDeadline: 230_000,
        windowDeadline: null,
      }),
    );
    expect(rooms.getTurnDeadline()).toBe(230_000);
    expect(seen).toEqual([30_000]);
    expect(rooms.remainingMs()).toBe(30_000);
  });

  it("客户端时钟偏快或偏慢 5 秒时，剩余毫秒数仍然正确", () => {
    // 偏快 5 秒：本地 105_000 时服务器说 100_000
    const fast = setup(105_000);
    fast.transport.fireText(
      timeSnapshotText({
        serverTime: 100_000,
        turnDeadline: 130_000,
        windowDeadline: null,
      }),
    );
    expect(fast.rooms.remainingMs()).toBe(30_000);

    // 偏慢 5 秒：本地 95_000 时服务器说 100_000
    const slow = setup(95_000);
    slow.transport.fireText(
      timeSnapshotText({
        serverTime: 100_000,
        turnDeadline: 130_000,
        windowDeadline: null,
      }),
    );
    expect(slow.rooms.remainingMs()).toBe(30_000);
  });

  it("计时中假时钟每推进 1 秒订阅者被通知一次、读数少 1000 毫秒", () => {
    const { clock, transport, rooms } = setup();
    const seen: Array<number | null> = [];
    rooms.onTurnTick((remainingMs) => seen.push(remainingMs));
    transport.fireText(
      timeSnapshotText({
        serverTime: 0,
        turnDeadline: 30_000,
        windowDeadline: null,
      }),
    );
    seen.length = 0; // 快照到达的通知不计入，这里只数每秒的

    clock.advance(1000);
    expect(seen).toEqual([29_000]);
    clock.advance(1000);
    expect(seen).toEqual([29_000, 28_000]);

    // 一次推进跨过两个整秒：通知两次，两次之间读数随本地时钟连续可读
    clock.advance(2500);
    expect(seen).toEqual([29_000, 28_000, 27_000, 26_000]);
    expect(rooms.remainingMs()).toBe(25_500);
  });

  it("turnDeadline 为 null 时不启动每秒通知，剩余时间是 null", () => {
    const { clock, transport, rooms } = setup();
    const seen: Array<number | null> = [];
    rooms.onTurnTick((remainingMs) => seen.push(remainingMs));

    transport.fireText(
      timeSnapshotText({
        serverTime: 0,
        turnDeadline: null,
        windowDeadline: null,
      }),
    );
    expect(seen).toEqual([null]); // 快照到达即清空通知
    seen.length = 0;
    clock.advance(5000);
    expect(seen).toEqual([]);
    expect(rooms.remainingMs()).toBeNull();
    expect(rooms.getTurnDeadline()).toBeNull();
  });

  it("快照把截止时间清成 null 后（轮到 AI）每秒通知停止", () => {
    const { clock, transport, rooms } = setup();
    const seen: Array<number | null> = [];
    rooms.onTurnTick((remainingMs) => seen.push(remainingMs));
    transport.fireText(
      timeSnapshotText({
        serverTime: 0,
        turnDeadline: 30_000,
        windowDeadline: null,
      }),
    );
    transport.fireText(
      timeSnapshotText({
        serverTime: 0,
        turnDeadline: null,
        windowDeadline: null,
      }),
    );
    seen.length = 0;
    clock.advance(5000);
    expect(seen).toEqual([]);
    expect(rooms.remainingMs()).toBeNull();
  });

  it("离开房间后每秒通知停止、截止时间清空", () => {
    const { clock, transport, rooms } = setup();
    const seen: Array<number | null> = [];
    rooms.onTurnTick((remainingMs) => seen.push(remainingMs));
    transport.fireText(
      timeSnapshotText({
        serverTime: 0,
        turnDeadline: 30_000,
        windowDeadline: null,
      }),
    );
    rooms.leaveRoom();
    seen.length = 0;
    clock.advance(5000);
    expect(seen).toEqual([]);
    expect(rooms.getTurnDeadline()).toBeNull();
    expect(rooms.remainingMs()).toBeNull();
  });
});

describe("房规开关", () => {
  it("setHouseRules 发出 set_house_rules，带上三条的当前值", () => {
    const { transport, rooms } = setup();
    rooms.setHouseRules({ stacking: true, sevenZero: false, jumpIn: true });
    expect(transport.sent).toEqual([
      '{"type":"set_house_rules","houseRules":{"stacking":true,"sevenZero":false,"jumpIn":true}}',
    ]);
  });

  it("未连接时设置房规的消息被丢弃", () => {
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
    rooms.setHouseRules({ stacking: true, sevenZero: true, jumpIn: true });
    expect(transport.sent).toEqual([]);
  });
});
