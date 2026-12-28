import { describe, expect, it } from "vitest";
import type {
  Card,
  HouseRules,
  MatchAction,
  MatchEvent,
  MatchView,
  RoomSeat,
  RoomSnapshot,
  RoomSnapshotMessage,
  ServerMessage,
} from "@uno/shared";
import {
  createFakeClock,
  createFakeRandomSource,
  createTestServer,
  type FakeClock,
  type FakeClient,
  type TestServer,
} from "./testing.js";

// 大厅协议测试：建房、加入、快照、凭据。全部走进程内服务器和假客户端。
// 随机源注入固定种子，房间码和凭据可复现；时钟只用于心跳通路，不在断言里出现。

// 房间码字符集来自规格：大写字母和数字去掉 0、O、1、I
const ROOM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{4}$/;
const RANDOM_NICKNAME_PATTERN = /^玩家\d{4}$/;
const SIXTEEN_CHARS = "一二三四五六七八九十一二三四五六";
const SEVENTEEN_CHARS = "一二三四五六七八九十一二三四五六七";

function createServer(seed: number): TestServer {
  return createTestServer({
    clock: createFakeClock(),
    random: createFakeRandomSource(seed),
  });
}

/** 取消息组里最后一份房间快照（一次推进送达多份快照时，最后一份才是最新状态） */
function snapshotOf(messages: ServerMessage[]): RoomSnapshot {
  const found = [...messages]
    .reverse()
    .find((message) => message.type === "room_snapshot");
  if (found === undefined || found.type !== "room_snapshot") {
    throw new Error("没有收到房间快照");
  }
  return found.room;
}

/** 取消息组里最后一份房间快照消息（含 serverTime、turnDeadline） */
function snapshotMessageOf(messages: ServerMessage[]): RoomSnapshotMessage {
  const found = [...messages]
    .reverse()
    .find((message) => message.type === "room_snapshot");
  if (found === undefined || found.type !== "room_snapshot") {
    throw new Error("没有收到房间快照");
  }
  return found;
}

function credentialOf(messages: ServerMessage[]): string {
  const found = messages.find((message) => message.type === "room_joined");
  if (found === undefined || found.type !== "room_joined") {
    throw new Error("没有收到重连凭据");
  }
  return found.credential;
}

function nicknameOf(seat: RoomSeat): string {
  return seat.nickname;
}

/** 从一条消息原文里提取所有牌 id（"id":"…" 形式的字段值） */
function cardIdsInText(text: string): string[] {
  const ids: string[] = [];
  for (const match of text.matchAll(/"id":"([^"]+)"/g)) {
    const id = match[1];
    if (id !== undefined) {
      ids.push(id);
    }
  }
  return ids;
}

interface MatchRoom {
  server: TestServer;
  clock: FakeClock;
  host: FakeClient;
  guest: FakeClient;
  roomCode: string;
  hostPlayerId: string;
  guestPlayerId: string;
  aiPlayerId: string;
  hostView: MatchView;
  guestView: MatchView;
  /** 开局那次广播的完整消息（含 serverTime、turnDeadline），供时间字段断言用 */
  openingHostMessages: ServerMessage[];
}

/** 建一个「房主 + 小明 + AI」的房间并开始对局，返回开局后的对局视图 */
function createMatchRoom(
  seed: number,
  options?: { heartbeatTimeoutMs?: number },
): MatchRoom {
  const clock = createFakeClock();
  const server = createTestServer({
    clock,
    random: createFakeRandomSource(seed),
    heartbeatTimeoutMs: options?.heartbeatTimeoutMs,
  });
  const host = server.connect();
  host.send({ type: "create_room", nickname: "房主" });
  const roomCode = snapshotOf(host.receive()).roomCode;
  const guest = server.connect();
  guest.send({ type: "join_room", roomCode, nickname: "小明" });
  guest.receive();
  host.receive();
  host.send({ type: "add_ai" });
  const aiPlayerId = snapshotOf(host.receive()).seats[2]?.playerId ?? "";
  guest.receive();
  host.send({ type: "start_match" });
  const hostOpening = host.receive();
  const hostRoom = snapshotOf(hostOpening);
  const guestRoom = snapshotOf(guest.receive());
  const hostView = hostRoom.match;
  const guestView = guestRoom.match;
  if (hostView === undefined || guestView === undefined) {
    throw new Error("开局后没有对局视图");
  }
  return {
    server,
    clock,
    host,
    guest,
    roomCode,
    hostPlayerId: hostRoom.you.playerId,
    guestPlayerId: guestRoom.you.playerId,
    aiPlayerId,
    hostView,
    guestView,
    openingHostMessages: hostOpening,
  };
}

interface SoloMatchRoom {
  server: TestServer;
  clock: FakeClock;
  roomCode: string;
  host: FakeClient;
  hostPlayerId: string;
  aiPlayerIds: string[];
  hostView: MatchView;
  /** 开局那次广播的完整消息（含 serverTime、turnDeadline），供时间字段断言用 */
  openingMessage: RoomSnapshotMessage;
}

/** 建一个「房主 + 多个 AI」的房间并开始对局；种子 56（两个 AI）能打完整局 */
function createSoloMatchRoom(
  seed: number,
  aiCount: number,
  options?: { turnTimerMs?: number; heartbeatTimeoutMs?: number },
): SoloMatchRoom {
  const clock = createFakeClock();
  const server = createTestServer({
    clock,
    random: createFakeRandomSource(seed),
    turnTimerMs: options?.turnTimerMs,
    heartbeatTimeoutMs: options?.heartbeatTimeoutMs,
  });
  const host = server.connect();
  host.send({ type: "create_room", nickname: "房主" });
  const roomCode = snapshotOf(host.receive()).roomCode;
  host.receive();
  const aiPlayerIds: string[] = [];
  for (let i = 0; i < aiCount; i += 1) {
    host.send({ type: "add_ai" });
    const seat = snapshotOf(host.receive()).seats.at(-1);
    if (seat === undefined) {
      throw new Error("添加 AI 后没有座位");
    }
    aiPlayerIds.push(seat.playerId);
  }
  host.send({ type: "start_match" });
  const openingMessages = host.receive();
  const hostView = snapshotOf(openingMessages).match;
  if (hostView === undefined) {
    throw new Error("开局后没有对局视图");
  }
  const openingMessage = snapshotMessageOf(openingMessages);
  return {
    server,
    clock,
    roomCode,
    host,
    hostPlayerId: hostView.players.find((seat) => !seat.isAi)?.playerId ?? "",
    aiPlayerIds,
    hostView,
    openingMessage,
  };
}

/** 取消息组里第一份带 events 的快照附带的对局事件；没有就返回 undefined */
function eventsOf(messages: ServerMessage[]): MatchEvent[] | undefined {
  const found = messages.find(
    (message) =>
      message.type === "room_snapshot" && message.events !== undefined,
  );
  if (found?.type !== "room_snapshot") {
    return undefined;
  }
  return found.events;
}

/**
 * 把视图里给出的一个合法动作映射成协议消息发出。
 * 真人驱动的公共逻辑：覆盖全部动作类型，含响应窗口的报 UNO、抓 UNO、跳牌
 * （跳牌就是普通 play 消息）和 7/0 换牌的选对象。
 */
function sendActionMessage(client: FakeClient, action: MatchAction): void {
  switch (action.type) {
    case "play":
      client.send({ type: "play", cardId: action.cardId });
      return;
    case "play_drawn":
      client.send({ type: "play_drawn", cardId: action.cardId });
      return;
    case "choose_color":
      client.send({ type: "choose_color", color: action.color });
      return;
    case "choose_swap_target":
      client.send({
        type: "choose_swap_target",
        targetPlayerId: action.targetPlayerId,
      });
      return;
    case "catch_uno":
      client.send({ type: "catch_uno", targetPlayerId: action.targetPlayerId });
      return;
    case "draw":
      client.send({ type: "draw" });
      return;
    case "keep_drawn":
      client.send({ type: "keep_drawn" });
      return;
    case "accept_draw":
      client.send({ type: "accept_draw" });
      return;
    case "challenge":
      client.send({ type: "challenge" });
      return;
    case "call_uno":
      client.send({ type: "call_uno" });
      return;
    case "stack":
      client.send({ type: "stack", cardId: action.cardId });
      return;
  }
}

describe("建房", () => {
  it("建房成功：先收到凭据再收到大厅快照，自己是唯一座位和房主", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room" });
    const messages = client.receive();
    expect(messages).toHaveLength(2);
    const room = snapshotOf(messages);
    expect(room.roomCode).toMatch(ROOM_CODE_PATTERN);
    expect(room.state).toBe("lobby");
    expect(room.houseRules).toEqual({
      stacking: false,
      sevenZero: false,
      jumpIn: false,
    });
    expect(room.seats).toHaveLength(1);
    expect(room.seats[0]).toEqual({
      playerId: expect.any(String),
      nickname: expect.any(String),
      isAi: false,
      connected: true,
      takeover: false,
    });
    expect(room.hostPlayerId).toBe(room.you.playerId);
    expect(room.hostPlayerId).toBe(room.seats[0]?.playerId);
    expect(credentialOf(messages)).toEqual(expect.any(String));
    server.close();
  });

  it("同一注入随机源下房间码和凭据可复现", () => {
    const first = createServer(7);
    const firstClient = first.connect();
    firstClient.send({ type: "create_room" });
    const firstMessages = firstClient.receive();
    const firstRoomCode = snapshotOf(firstMessages).roomCode;
    const firstCredential = credentialOf(firstMessages);
    first.close();

    const second = createServer(7);
    const secondClient = second.connect();
    secondClient.send({ type: "create_room" });
    const secondMessages = secondClient.receive();
    expect(snapshotOf(secondMessages).roomCode).toBe(firstRoomCode);
    expect(credentialOf(secondMessages)).toBe(firstCredential);
    second.close();
  });

  it("两个真人的凭据不同，先后建的房间房间码也不同", () => {
    const server = createServer(7);
    const first = server.connect();
    first.send({ type: "create_room" });
    const firstMessages = first.receive();
    const firstRoomCode = snapshotOf(firstMessages).roomCode;
    const firstCredential = credentialOf(firstMessages);

    const second = server.connect();
    second.send({ type: "create_room" });
    const secondMessages = second.receive();
    expect(snapshotOf(secondMessages).roomCode).not.toBe(firstRoomCode);
    expect(credentialOf(secondMessages)).not.toBe(firstCredential);
    server.close();
  });

  it("昵称不填时用「玩家」加 4 位数字", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toMatch(
      RANDOM_NICKNAME_PATTERN,
    );
    server.close();
  });

  it("昵称两侧空白被去掉；全空白的昵称同样用随机昵称", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "  阿明  " });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("阿明");

    const blank = server.connect();
    blank.send({ type: "create_room", nickname: "   " });
    expect(snapshotOf(blank.receive()).seats[0]?.nickname).toMatch(
      RANDOM_NICKNAME_PATTERN,
    );
    server.close();
  });

  it("昵称正好 16 个字符被接受", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: SIXTEEN_CHARS });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe(SIXTEEN_CHARS);
    server.close();
  });

  it("昵称超过 16 个字符收到 invalid_message，不会进入房间", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: SEVENTEEN_CHARS });
    expect(client.receive()).toEqual([
      { type: "error", code: "invalid_message", message: expect.any(String) },
    ]);
    // 房间没有建出来：之后再建房，座位里没有之前那个超长昵称
    client.send({ type: "create_room", nickname: "阿明" });
    const room = snapshotOf(client.receive());
    expect(room.seats).toHaveLength(1);
    expect(room.seats[0]?.nickname).toBe("阿明");
    server.close();
  });

  it("昵称类型不对收到 invalid_message，服务器不崩溃", () => {
    const server = createServer(7);
    const client = server.connect();
    client.sendRaw('{"type":"create_room","nickname":42}');
    expect(client.receive()).toEqual([
      { type: "error", code: "invalid_message", message: expect.any(String) },
    ]);
    client.send({ type: "create_room" });
    expect(snapshotOf(client.receive()).roomCode).toMatch(ROOM_CODE_PATTERN);
    server.close();
  });

  it("昵称里的 C0 控制字符被剔除：「中」+U+0001+「明」得到「中明」", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "中\u0001明" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("中明");
    server.close();
  });

  it("昵称里的 C1 控制字符（U+007F 到 U+009F）被剔除", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "阿\u007F明\u009F好" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("阿明好");
    server.close();
  });

  it("昵称里的双向文本控制字符（U+202A 到 U+202E）被剔除", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "阿\u202A明\u202E好" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("阿明好");
    server.close();
  });

  it("昵称里的双向文本隔离符（U+2066 到 U+2069）被剔除", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "阿\u2066明\u2069好" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("阿明好");
    server.close();
  });

  it("昵称里的零宽字符（U+200B 到 U+200F）被剔除", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "阿\u200B明\u200D好" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("阿明好");
    server.close();
  });

  it("昵称里的零宽不换行空格（U+FEFF）被剔除", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "阿\uFEFF明" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("阿明");
    server.close();
  });

  it("昵称里的孤立代理项被剔除，合法的代理对保留", () => {
    const server = createServer(7);
    const client = server.connect();
    // 未配对的 \uD800 是孤立代理项：剔除
    client.sendRaw('{"type":"create_room","nickname":"阿\\uD800明"}');
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe("阿明");

    // 🎲（U+1F3B2）在 UTF-16 里是合法的代理对：原样保留
    const pair = server.connect();
    pair.sendRaw('{"type":"create_room","nickname":"阿\\ud83c\\udfb2明"}');
    expect(snapshotOf(pair.receive()).seats[0]?.nickname).toBe("阿🎲明");
    server.close();
  });

  it("昵称长度按剔除后的算：控制字符不算长度；剔除后仍超长照旧拒绝", () => {
    const server = createServer(7);
    const client = server.connect();
    // 16 个汉字 + 1 个双向控制字符：原始 17 个单元，剔除后 16 个，接受
    client.send({ type: "create_room", nickname: `\u202E${SIXTEEN_CHARS}` });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toBe(SIXTEEN_CHARS);

    // 剔除掉控制字符后仍有 17 个汉字：照旧收到 invalid_message
    const other = server.connect();
    other.send({ type: "create_room", nickname: `\u200B${SEVENTEEN_CHARS}` });
    expect(other.receive()).toEqual([
      { type: "error", code: "invalid_message", message: expect.any(String) },
    ]);
    server.close();
  });

  it("剔除后只剩控制字符的昵称用随机昵称", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "create_room", nickname: "\u0001\u202E\uFEFF" });
    expect(snapshotOf(client.receive()).seats[0]?.nickname).toMatch(
      RANDOM_NICKNAME_PATTERN,
    );
    server.close();
  });
});

describe("加入", () => {
  it("第二个真人凭码加入后，两人都收到座位一致的新快照", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const guestMessages = guest.receive();
    expect(guestMessages).toHaveLength(2);
    expect(credentialOf(guestMessages)).toEqual(expect.any(String));
    const guestRoom = snapshotOf(guestMessages);

    const hostRoom = snapshotOf(host.receive());
    expect(hostRoom.seats).toEqual(guestRoom.seats);
    expect(hostRoom.seats.map((seat) => seat.nickname)).toEqual([
      "房主",
      "小明",
    ]);
    expect(guestRoom.roomCode).toBe(roomCode);
    expect(guestRoom.hostPlayerId).toBe(guestRoom.seats[0]?.playerId);
    expect(guestRoom.you.playerId).toBe(guestRoom.seats[1]?.playerId);
    expect(hostRoom.you.playerId).toBe(hostRoom.seats[0]?.playerId);
    server.close();
  });

  it("房间码大小写不敏感、首尾空白被忽略", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode: ` ${roomCode.toLowerCase()} ` });
    const messages = guest.receive();
    expect(messages).toHaveLength(2);
    expect(snapshotOf(messages).roomCode).toBe(roomCode);
    server.close();
  });

  it("不存在的房间码收到 room_not_found", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "join_room", roomCode: "AB2D" });
    expect(client.receive()).toEqual([
      {
        type: "error",
        code: "room_not_found",
        message: "房间码不存在，请检查后重试",
      },
    ]);
    server.close();
  });

  it("加入时昵称同样剔除控制字符", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小\u0007明" });
    const room = snapshotOf(guest.receive());
    expect(room.seats).toHaveLength(2);
    expect(room.seats[1]?.nickname).toBe("小明");
    server.close();
  });

  it.each(["ABC", "AB0D", "ABOD", "A B2", "12", ""])(
    "房间码格式不合法（%s）收到 invalid_message",
    (roomCode) => {
      const server = createServer(7);
      const client = server.connect();
      client.send({ type: "join_room", roomCode });
      expect(client.receive()).toEqual([
        { type: "error", code: "invalid_message", message: expect.any(String) },
      ]);
      server.close();
    },
  );

  it("第 9 个真人加入收到 room_full，原有 8 人不会因此收到新快照", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const members: FakeClient[] = [host];
    for (let i = 1; i < 8; i += 1) {
      const joiner = server.connect();
      joiner.send({ type: "join_room", roomCode });
      members.push(joiner);
      // 每次正常加入都会广播快照，先清空，只留第 9 人的结果待查
      for (const member of members) {
        member.receive();
      }
    }

    const ninth = server.connect();
    ninth.send({ type: "join_room", roomCode });
    expect(ninth.receive()).toEqual([
      {
        type: "error",
        code: "room_full",
        message: "房间已满（最多 8 个座位）",
      },
    ]);
    for (const member of members) {
      expect(member.receive()).toEqual([]);
    }
    server.close();
  });

  it("任何真人收到的全部消息里都不出现别人的凭据", () => {
    const server = createServer(7);
    const clients: FakeClient[] = [];
    const logs: string[][] = [];
    const credentials: string[] = [];

    // 收走所有还挂着的消息，记进各自的完整收件记录
    const record = (): void => {
      for (const [index, client] of clients.entries()) {
        for (const message of client.receive()) {
          logs[index].push(JSON.stringify(message));
        }
      }
    };

    const host = server.connect();
    clients.push(host);
    logs.push([]);
    host.send({ type: "create_room" });
    const hostMessages = host.receive();
    credentials.push(credentialOf(hostMessages));
    for (const message of hostMessages) {
      logs[0].push(JSON.stringify(message));
    }
    const roomCode = snapshotOf(hostMessages).roomCode;

    for (let i = 0; i < 5; i += 1) {
      const joiner = server.connect();
      clients.push(joiner);
      logs.push([]);
      joiner.send({ type: "join_room", roomCode });
      const joinerMessages = joiner.receive();
      credentials.push(credentialOf(joinerMessages));
      for (const message of joinerMessages) {
        logs[clients.length - 1].push(JSON.stringify(message));
      }
      record();
    }

    // 每个人的完整记录里有自己的凭据，但绝没有别人的
    for (let i = 0; i < logs.length; i += 1) {
      const log = logs[i].join("\n");
      expect(log).toContain(credentials[i]);
      for (let j = 0; j < credentials.length; j += 1) {
        if (j !== i) {
          expect(log).not.toContain(credentials[j]);
        }
      }
    }
    server.close();
  });
});

describe("离开", () => {
  it("非房主离开后其余人收到少了一个座位的快照，离开者凭码再加入排末尾、拿到新凭据", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const guestCredential = credentialOf(guest.receive());
    const guestPlayerId = snapshotOf(host.receive()).seats[1]?.playerId;

    guest.send({ type: "leave_room" });
    const hostRoom = snapshotOf(host.receive());
    expect(hostRoom.seats.map(nicknameOf)).toEqual(["房主"]);
    expect(hostRoom.seats.map((seat) => seat.playerId)).not.toContain(
      guestPlayerId,
    );
    // 主动离开不收到任何消息
    expect(guest.receive()).toEqual([]);

    // 凭同一个房间码再加入：排末尾，作为新玩家拿到新凭据
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const rejoinedMessages = guest.receive();
    expect(rejoinedMessages).toHaveLength(2);
    expect(credentialOf(rejoinedMessages)).not.toBe(guestCredential);
    const rejoinedRoom = snapshotOf(rejoinedMessages);
    expect(rejoinedRoom.seats.map(nicknameOf)).toEqual(["房主", "小明"]);
    expect(rejoinedRoom.you.playerId).toBe(rejoinedRoom.seats[1]?.playerId);
    expect(rejoinedRoom.you.playerId).not.toBe(guestPlayerId);
    const hostRoomAfterRejoin = snapshotOf(host.receive());
    expect(hostRoomAfterRejoin.seats).toEqual(rejoinedRoom.seats);
    server.close();
  });

  it("不在任何房间里时 leave_room 被忽略", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "leave_room" });
    expect(client.receive()).toEqual([]);
    server.close();
  });

  it("房主离开后房主转给加入最早的真人，原房主再加入是普通玩家（不转回）", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const first = server.connect();
    first.send({ type: "join_room", roomCode, nickname: "甲" });
    first.receive();
    const second = server.connect();
    second.send({ type: "join_room", roomCode, nickname: "乙" });
    second.receive();
    first.receive();
    const hostPlayerId = snapshotOf(host.receive()).hostPlayerId;

    host.send({ type: "leave_room" });
    const firstRoom = snapshotOf(first.receive());
    expect(firstRoom.hostPlayerId).not.toBe(hostPlayerId);
    expect(firstRoom.hostPlayerId).toBe(firstRoom.seats[0]?.playerId);
    expect(firstRoom.seats.map(nicknameOf)).toEqual(["甲", "乙"]);
    expect(snapshotOf(second.receive()).hostPlayerId).toBe(
      firstRoom.hostPlayerId,
    );

    // 原房主凭码再加入：普通玩家排末尾，房主没有转回给他
    host.send({ type: "join_room", roomCode, nickname: "回来的房主" });
    const rejoinedRoom = snapshotOf(host.receive());
    expect(rejoinedRoom.seats.map(nicknameOf)).toEqual([
      "甲",
      "乙",
      "回来的房主",
    ]);
    expect(rejoinedRoom.you.playerId).toBe(rejoinedRoom.seats[2]?.playerId);
    expect(rejoinedRoom.hostPlayerId).toBe(rejoinedRoom.seats[0]?.playerId);
    server.close();
  });
});

describe("已在房间里的连接", () => {
  const ALREADY_IN_ROOM = {
    type: "error",
    code: "already_in_room",
    message: "你已经在房间里了，请先离开当前房间",
  } as const;

  it("同一连接连发两次 join_room：第二次收到 already_in_room，房间里不多出座位", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    expect(guest.receive()).toEqual([ALREADY_IN_ROOM]);
    // 座位没有变化：房主加 AI 触发一次快照，座位只有原来的两位
    host.send({ type: "add_ai" });
    expect(snapshotOf(host.receive()).seats.map(nicknameOf)).toEqual([
      "房主",
      "小明",
      "AI1",
    ]);
    server.close();
  });

  it("在房间里发 create_room 被拒，原房间不受影响", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    host.send({ type: "create_room", nickname: "房主" });
    expect(host.receive()).toEqual([ALREADY_IN_ROOM]);
    // 原房间还在：凭原房间码加入成功，座位里没有多出来的建房者
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const room = snapshotOf(guest.receive());
    expect(room.roomCode).toBe(roomCode);
    expect(room.seats.map(nicknameOf)).toEqual(["房主", "小明"]);
    server.close();
  });

  it("加入第二个房间被拒后，原房间事件照常、第二个房间的事件不会发来", () => {
    const server = createServer(7);
    const hostA = server.connect();
    hostA.send({ type: "create_room", nickname: "甲房主" });
    const codeA = snapshotOf(hostA.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode: codeA, nickname: "小明" });
    guest.receive();
    hostA.receive();
    const hostB = server.connect();
    hostB.send({ type: "create_room", nickname: "乙房主" });
    const codeB = snapshotOf(hostB.receive()).roomCode;

    guest.send({ type: "join_room", roomCode: codeB, nickname: "小明" });
    expect(guest.receive()).toEqual([ALREADY_IN_ROOM]);
    expect(hostB.receive()).toEqual([]);

    // 乙房间的事件与小明无关，甲房间的事件照常送达
    hostB.send({ type: "add_ai" });
    expect(guest.receive()).toEqual([]);
    hostA.send({ type: "add_ai" });
    const room = snapshotOf(guest.receive());
    expect(room.roomCode).toBe(codeA);
    expect(room.seats.map(nicknameOf)).toEqual(["甲房主", "小明", "AI1"]);
    server.close();
  });

  it("离开当前房间之后可以再加入其他房间或重新建房", () => {
    const server = createServer(7);
    const hostA = server.connect();
    hostA.send({ type: "create_room", nickname: "甲房主" });
    const codeA = snapshotOf(hostA.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode: codeA, nickname: "小明" });
    guest.receive();
    hostA.receive();

    guest.send({ type: "leave_room" });
    hostA.receive();
    const hostB = server.connect();
    hostB.send({ type: "create_room", nickname: "乙房主" });
    const codeB = snapshotOf(hostB.receive()).roomCode;
    guest.send({ type: "join_room", roomCode: codeB, nickname: "小明" });
    expect(snapshotOf(guest.receive()).roomCode).toBe(codeB);

    guest.send({ type: "leave_room" });
    guest.send({ type: "create_room", nickname: "小明" });
    const ownRoom = snapshotOf(guest.receive());
    expect(ownRoom.roomCode).not.toBe(codeA);
    expect(ownRoom.roomCode).not.toBe(codeB);
    expect(ownRoom.hostPlayerId).toBe(ownRoom.you.playerId);
    server.close();
  });
});

describe("移除座位", () => {
  it("房主移除真人：被移出者收到 kicked 后可再次加入，其余人收到少一人的快照", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    const guestPlayerId = snapshotOf(host.receive()).seats[1]?.playerId;

    host.send({ type: "remove_seat", playerId: guestPlayerId ?? "" });
    expect(guest.receive()).toEqual([{ type: "kicked", reason: "removed" }]);
    const hostRoom = snapshotOf(host.receive());
    expect(hostRoom.seats.map(nicknameOf)).toEqual(["房主"]);

    // 被移出的真人可以再次加入，作为新玩家拿到新凭据
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const rejoinedMessages = guest.receive();
    expect(rejoinedMessages).toHaveLength(2);
    expect(snapshotOf(rejoinedMessages).seats.map(nicknameOf)).toEqual([
      "房主",
      "小明",
    ]);
    server.close();
  });

  it("非房主移除别人收到 not_host，座位不变", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guestA = server.connect();
    guestA.send({ type: "join_room", roomCode, nickname: "甲" });
    guestA.receive();
    const guestB = server.connect();
    guestB.send({ type: "join_room", roomCode, nickname: "乙" });
    guestB.receive();
    guestA.receive();
    const guestBPlayerId = snapshotOf(host.receive()).seats[2]?.playerId;

    guestA.send({ type: "remove_seat", playerId: guestBPlayerId ?? "" });
    expect(guestA.receive()).toEqual([
      {
        type: "error",
        code: "not_host",
        message: "只有房主可以这样做",
      },
    ]);
    // 座位不变：谁都不会收到新快照
    expect(host.receive()).toEqual([]);
    expect(guestB.receive()).toEqual([]);
    server.close();
  });

  it("房主移除自己等同离开：房主转给最早的真人，自己不收 kicked", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const first = server.connect();
    first.send({ type: "join_room", roomCode, nickname: "甲" });
    first.receive();
    const second = server.connect();
    second.send({ type: "join_room", roomCode, nickname: "乙" });
    second.receive();
    first.receive();
    const hostPlayerId = snapshotOf(host.receive()).hostPlayerId;

    host.send({ type: "remove_seat", playerId: hostPlayerId });
    // 等同 leave_room：没有 kicked、没有确认
    expect(host.receive()).toEqual([]);
    const firstRoom = snapshotOf(first.receive());
    expect(firstRoom.seats.map(nicknameOf)).toEqual(["甲", "乙"]);
    expect(firstRoom.hostPlayerId).toBe(firstRoom.seats[0]?.playerId);
    server.close();
  });

  it("目标座位不存在时忽略，不给任何人发消息", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    host.send({ type: "remove_seat", playerId: "p999" });
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    server.close();
  });

  it("不在任何房间里时移除座位收到 not_host", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "remove_seat", playerId: "p1" });
    expect(client.receive()).toEqual([
      {
        type: "error",
        code: "not_host",
        message: "只有房主可以这样做",
      },
    ]);
    server.close();
  });
});

describe("添加 AI", () => {
  it("房主添加 AI：快照里多出 isAi、connected 为 true 的 AI 座位，昵称是 AI 加递增序号", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const room = snapshotOf(host.receive());
    expect(room.seats[0]).toEqual({
      playerId: expect.any(String),
      nickname: "房主",
      isAi: false,
      connected: true,
      takeover: false,
    });

    host.send({ type: "add_ai" });
    const roomWithAi = snapshotOf(host.receive());
    expect(roomWithAi.seats).toHaveLength(2);
    expect(roomWithAi.seats[1]).toEqual({
      playerId: expect.any(String),
      nickname: "AI1",
      isAi: true,
      connected: true,
      takeover: false,
    });

    host.send({ type: "add_ai" });
    const roomWithTwo = snapshotOf(host.receive());
    expect(roomWithTwo.seats[2]).toEqual({
      playerId: expect.any(String),
      nickname: "AI2",
      isAi: true,
      connected: true,
      takeover: false,
    });
    server.close();
  });

  it("移除 AI 后序号继续递增，同一个房间里 AI 不重名", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    host.receive();

    host.send({ type: "add_ai" });
    const firstAiPlayerId = snapshotOf(host.receive()).seats[1]?.playerId;
    host.send({ type: "remove_seat", playerId: firstAiPlayerId ?? "" });
    expect(snapshotOf(host.receive()).seats.map(nicknameOf)).toEqual(["房主"]);

    host.send({ type: "add_ai" });
    expect(snapshotOf(host.receive()).seats.map(nicknameOf)).toEqual([
      "房主",
      "AI2",
    ]);
    server.close();
  });

  it("加满 8 个座位后再添加收到 room_full，其余座位不收到新快照", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    for (let i = 2; i <= 8; i += 1) {
      host.send({ type: "add_ai" });
      expect(snapshotOf(host.receive()).seats).toHaveLength(i);
    }

    host.send({ type: "add_ai" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "room_full",
        message: "房间已满（最多 8 个座位）",
      },
    ]);

    // 已满的房间里别人也加不进来
    const joiner = server.connect();
    joiner.send({ type: "join_room", roomCode });
    expect(joiner.receive()).toEqual([
      {
        type: "error",
        code: "room_full",
        message: "房间已满（最多 8 个座位）",
      },
    ]);
    server.close();
  });

  it("非房主添加 AI 收到 not_host，座位不变", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    guest.send({ type: "add_ai" });
    expect(guest.receive()).toEqual([
      {
        type: "error",
        code: "not_host",
        message: "只有房主可以这样做",
      },
    ]);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("不在任何房间里时添加 AI 收到 not_host", () => {
    const server = createServer(7);
    const client = server.connect();
    client.send({ type: "add_ai" });
    expect(client.receive()).toEqual([
      {
        type: "error",
        code: "not_host",
        message: "只有房主可以这样做",
      },
    ]);
    server.close();
  });

  it("房主移除 AI：直接移除，快照里少了它", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    host.receive();
    host.send({ type: "add_ai" });
    const aiPlayerId = snapshotOf(host.receive()).seats[1]?.playerId;

    host.send({ type: "remove_seat", playerId: aiPlayerId ?? "" });
    const room = snapshotOf(host.receive());
    expect(room.seats.map(nicknameOf)).toEqual(["房主"]);
    expect(room.seats.map((seat) => seat.playerId)).not.toContain(aiPlayerId);
    server.close();
  });
});

describe("房规开关", () => {
  /** 默认房规：三条全关，见 rooms.ts 的 handleCreateRoom */
  const DEFAULT_HOUSE_RULES = {
    stacking: false,
    sevenZero: false,
    jumpIn: false,
  };
  /** 房主要设置的新房规 */
  const NEW_HOUSE_RULES = { stacking: true, sevenZero: true, jumpIn: false };

  function createTwoHumanRoom(seed: number): {
    server: TestServer;
    host: FakeClient;
    guest: FakeClient;
    roomCode: string;
  } {
    const server = createServer(seed);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    return { server, host, guest, roomCode };
  }

  it("房主在大厅设置房规：之后所有真人的快照里都是新的房规", () => {
    const { server, host, guest } = createTwoHumanRoom(1);
    host.send({ type: "set_house_rules", houseRules: NEW_HOUSE_RULES });
    expect(snapshotOf(host.receive()).houseRules).toEqual(NEW_HOUSE_RULES);
    expect(snapshotOf(guest.receive()).houseRules).toEqual(NEW_HOUSE_RULES);
    server.close();
  });

  it("非房主设置房规收到 not_host，房规不变", () => {
    const { server, host, guest } = createTwoHumanRoom(1);
    guest.send({ type: "set_house_rules", houseRules: NEW_HOUSE_RULES });
    expect(guest.receive()).toEqual([
      { type: "error", code: "not_host", message: "只有房主可以这样做" },
    ]);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("不在任何房间里设置房规收到 not_host", () => {
    const server = createServer(1);
    const outsider = server.connect();
    outsider.send({ type: "set_house_rules", houseRules: NEW_HOUSE_RULES });
    expect(outsider.receive()).toEqual([
      { type: "error", code: "not_host", message: "只有房主可以这样做" },
    ]);
    server.close();
  });

  it("对局中设置房规收到 not_in_lobby，其他人收不到新快照", () => {
    const room = createMatchRoom(1);
    room.host.send({
      type: "set_house_rules",
      houseRules: NEW_HOUSE_RULES,
    });
    // 被拒绝时状态不变，没有广播；房规不变由「开局带着设置的房规」一条覆盖
    expect(room.host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_lobby",
        message: "只有在大厅里才能这样做",
      },
    ]);
    expect(room.guest.receive()).toEqual([]);
    room.server.close();
  });

  it("字段缺失或类型不对收到 invalid_message，房规不变", () => {
    const { server, host } = createTwoHumanRoom(1);
    // 缺 jumpIn：三个开关都必须是布尔值，解码层就拒绝
    host.sendRaw(
      '{"type":"set_house_rules","houseRules":{"stacking":true,"sevenZero":false}}',
    );
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "invalid_message",
        message: "消息格式不正确，已被拒绝",
      },
    ]);
    // jumpIn 是数字：同样结构不合法
    host.sendRaw(
      '{"type":"set_house_rules","houseRules":{"stacking":true,"sevenZero":false,"jumpIn":1}}',
    );
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "invalid_message",
        message: "消息格式不正确，已被拒绝",
      },
    ]);
    // 结构不合法的消息不改动房规：开局快照里仍是默认的全关
    host.send({ type: "start_match" });
    const room = snapshotOf(host.receive());
    expect(room.houseRules).toEqual(DEFAULT_HOUSE_RULES);
    server.close();
  });

  it("开局带着设置的房规：规则引擎收到的就是设置的那份", () => {
    // 本分支的规则引擎还没有实现三条房规的行为（叠加、7/0、跳牌都在后续
    // ticket 合入）：引擎侧只能验证 createMatch 原样收到这份房规。
    // 这里验证「设置 → 开局」整条链路走得通、开局快照带设置的房规；
    // 叠加合入后在这里补「+2 不再直接摸两张」的行为断言。
    const { server, host, guest } = createTwoHumanRoom(1);
    host.send({ type: "set_house_rules", houseRules: NEW_HOUSE_RULES });
    host.receive();
    guest.receive();
    host.send({ type: "start_match" });
    const hostRoom = snapshotOf(host.receive());
    expect(hostRoom.state).toBe("match");
    expect(hostRoom.match).toBeDefined();
    expect(hostRoom.houseRules).toEqual(NEW_HOUSE_RULES);
    expect(snapshotOf(guest.receive()).houseRules).toEqual(NEW_HOUSE_RULES);
    server.close();
  });
});

describe("开始对局", () => {
  it("房主开始对局：房间状态变为 match，真人收到带自己手牌的对局快照", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    host.receive();
    host.send({ type: "add_ai" });
    host.receive();

    host.send({ type: "start_match" });
    const room = snapshotOf(host.receive());
    expect(room.state).toBe("match");
    const view = room.match;
    expect(view).toBeDefined();
    if (view === undefined) {
      return;
    }
    expect(view.phase).toBe("awaiting_play");
    expect(view.hand).toHaveLength(7);
    expect(view.players).toHaveLength(2);
    expect(view.players.map((player) => player.handCount)).toEqual([7, 7]);
    expect(view.players.map((player) => player.isAi)).toEqual([false, true]);
    expect(view.players.map((player) => player.playerId)).toContain(
      view.currentPlayerId,
    );
    // 108 张减去两人 14 张手牌和 1 张弃牌堆顶
    expect(view.drawPileCount).toBe(93);
    expect(view.discardTop.id).toEqual(expect.any(String));
    // 首张不会是万能牌或 +4：这两种开局会重洗重翻
    expect(view.discardTop.kind).not.toBe("wild");
    expect(view.discardTop.kind).not.toBe("wild_draw_four");
    // 当前颜色就是弃牌堆顶的颜色
    if (
      view.discardTop.kind === "number" ||
      view.discardTop.kind === "skip" ||
      view.discardTop.kind === "reverse" ||
      view.discardTop.kind === "draw_two"
    ) {
      expect(view.currentColor).toBe(view.discardTop.color);
    }
    server.close();
  });

  it("两名真人加 AI 开局：每个真人的全部消息原文里只出现自己的手牌和弃牌堆顶", () => {
    const server = createServer(7);
    const clients: FakeClient[] = [];
    const logs: string[][] = [];
    // 收走所有还挂着的消息，记进各自的完整收件记录
    const record = (): void => {
      for (const [index, client] of clients.entries()) {
        for (const message of client.receive()) {
          logs[index].push(JSON.stringify(message));
        }
      }
    };

    const host = server.connect();
    clients.push(host);
    logs.push([]);
    host.send({ type: "create_room", nickname: "房主" });
    const hostMessages = host.receive();
    const roomCode = snapshotOf(hostMessages).roomCode;
    for (const message of hostMessages) {
      logs[0].push(JSON.stringify(message));
    }

    const guest = server.connect();
    clients.push(guest);
    logs.push([]);
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const guestMessages = guest.receive();
    for (const message of guestMessages) {
      logs[1].push(JSON.stringify(message));
    }
    record();

    host.send({ type: "add_ai" });
    record();
    host.send({ type: "start_match" });
    record();

    // 各自完整收件记录里出现过的牌 id 集合
    const seenIds = logs.map((log) => {
      const snapshotLines = log.filter((line) =>
        line.includes('"type":"room_snapshot"'),
      );
      const lastLine = snapshotLines.at(-1);
      expect(lastLine).toBeDefined();
      if (lastLine === undefined) {
        throw new Error("没有收到房间快照");
      }
      const parsed: unknown = JSON.parse(lastLine);
      const room = (parsed as { room: RoomSnapshot }).room;
      const view = room.match;
      expect(view).toBeDefined();
      if (view === undefined) {
        throw new Error("最新快照里没有对局视图");
      }
      // 自己的手牌是 7 张
      expect(view.hand).toHaveLength(7);
      const seen = new Set(log.flatMap((line) => cardIdsInText(line)));
      const allowed = new Set([
        ...view.hand.map((card) => card.id),
        view.discardTop.id,
      ]);
      // 消息里出现过的牌 id 都在自己允许的集合里：没有别人的手牌，也没有摸牌堆
      for (const id of seen) {
        expect(allowed.has(id)).toBe(true);
      }
      // 自己的手牌和弃牌堆顶确实出现在消息里（守卫提取逻辑本身）
      for (const id of allowed) {
        expect(seen.has(id)).toBe(true);
      }
      return { seen, discardTopId: view.discardTop.id };
    });

    // 独立判据：两名真人的消息里（去掉公开的弃牌堆顶）不能有同一张牌。
    // 一张牌只会在一个地方：某人的手牌、摸牌堆或弃牌堆顶。
    for (let i = 0; i < seenIds.length; i += 1) {
      for (let j = i + 1; j < seenIds.length; j += 1) {
        const first = seenIds[i];
        const second = seenIds[j];
        if (first === undefined || second === undefined) {
          continue;
        }
        for (const id of first.seen) {
          if (id !== first.discardTopId) {
            expect(second.seen.has(id)).toBe(false);
          }
        }
      }
    }
    server.close();
  });

  it("只有房主一人时开始对局收到 not_enough_players，房间还在大厅", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    host.receive();

    host.send({ type: "start_match" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "not_enough_players",
        message: "至少需要 2 名玩家才能开始",
      },
    ]);
    host.send({ type: "add_ai" });
    expect(snapshotOf(host.receive()).state).toBe("lobby");
    server.close();
  });

  it("非房主开始对局收到 not_host", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    guest.send({ type: "start_match" });
    expect(guest.receive()).toEqual([
      {
        type: "error",
        code: "not_host",
        message: "只有房主可以这样做",
      },
    ]);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("对局进行中凭房间码加入收到 room_in_match", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "start_match" });
    host.receive();

    const joiner = server.connect();
    joiner.send({ type: "join_room", roomCode, nickname: "小明" });
    expect(joiner.receive()).toEqual([
      {
        type: "error",
        code: "room_in_match",
        message: "该房间正在对局，暂时无法加入",
      },
    ]);
    server.close();
  });

  it("对局进行中 add_ai、remove_seat 收到 not_in_lobby", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    host.receive();
    host.send({ type: "add_ai" });
    const aiPlayerId = snapshotOf(host.receive()).seats[1]?.playerId;
    host.send({ type: "start_match" });
    host.receive();

    host.send({ type: "add_ai" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_lobby",
        message: "只有在大厅里才能这样做",
      },
    ]);
    host.send({ type: "remove_seat", playerId: aiPlayerId ?? "" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_lobby",
        message: "只有在大厅里才能这样做",
      },
    ]);
    server.close();
  });

  it("开局快照附带开局事件：match_started 在前，两位真人收到的一致", () => {
    const server = createServer(1);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({ type: "add_ai" });
    host.receive();
    guest.receive();
    host.send({ type: "start_match" });
    const hostMessages = host.receive();
    const guestMessages = guest.receive();
    const opening = eventsOf(hostMessages);
    if (opening === undefined) {
      throw new Error("开局快照没有附带事件");
    }
    expect(opening[0]?.type).toBe("match_started");
    const first = opening[0];
    if (first?.type !== "match_started") {
      throw new Error("开局第一个事件不是 match_started");
    }
    // 事件里的首张与快照里对局视图的弃牌堆顶一致
    expect(first.openingCard.id).toBe(
      snapshotOf(hostMessages).match?.discardTop.id,
    );
    expect(["forward", "backward"]).toContain(first.direction);
    // 事件是公共信息：两位真人收到的一致
    expect(eventsOf(guestMessages)).toEqual(opening);
    server.close();
  });
});

describe("对局动作", () => {
  /** 种子 1：房主先手，第一张能出的牌是数字牌，手里还有不能出的牌 */
  const HOST_FIRST_SEED = 1;
  /** 种子 18：房主先手，摸一张摸到的牌正好能出 */
  const HOST_DRAW_PLAYABLE_SEED = 18;

  it("轮到的真人出牌成功：两位真人都收到带事件的新快照，他的手牌少了那张", () => {
    const { server, host, guest, hostPlayerId, hostView } =
      createMatchRoom(HOST_FIRST_SEED);
    // 种子前提：轮到房主，且有数字牌可出
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const play = hostView.legalActions.find((action) => action.type === "play");
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主没有可出的数字牌");
    }
    const playedCard = hostView.hand.find((card) => card.id === play.cardId);
    if (playedCard === undefined) {
      throw new Error("种子前提不成立：可出的牌不在手牌里");
    }

    host.send({ type: "play", cardId: play.cardId });
    const hostMessages = host.receive();
    const hostRoom = snapshotOf(hostMessages);
    expect(hostRoom.match?.hand.map((card) => card.id)).toEqual(
      hostView.hand.map((card) => card.id).filter((id) => id !== play.cardId),
    );
    // 事件随快照下发：只有一张 played，牌就是打出的那张
    expect(eventsOf(hostMessages)).toEqual([
      { type: "played", playerId: hostPlayerId, card: playedCard },
    ]);

    const guestMessages = guest.receive();
    const guestRoom = snapshotOf(guestMessages);
    expect(eventsOf(guestMessages)).toEqual([
      { type: "played", playerId: hostPlayerId, card: playedCard },
    ]);
    const hostSeat = guestRoom.match?.players.find(
      (seat) => seat.playerId === hostPlayerId,
    );
    expect(hostSeat?.handCount).toBe(hostView.hand.length - 1);
    server.close();
  });

  it("轮到的真人摸牌成功：进入等待出摸到的牌，drawnCard 只有他自己看得到", () => {
    const { server, host, guest, hostPlayerId, hostView } = createMatchRoom(
      HOST_DRAW_PLAYABLE_SEED,
    );
    expect(hostView.currentPlayerId).toBe(hostPlayerId);

    host.send({ type: "draw" });
    const hostMessages = host.receive();
    const hostRoom = snapshotOf(hostMessages);
    const ownView = hostRoom.match;
    expect(ownView?.phase).toBe("awaiting_play_drawn");
    expect(ownView?.hand).toHaveLength(hostView.hand.length + 1);
    // 摸到的那张在 legalActions 里，事件只带张数
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    const drawnAction = ownView?.legalActions[0];
    expect(drawnAction?.type).toBe("play_drawn");
    if (drawnAction?.type !== "play_drawn") {
      throw new Error("种子前提不成立：摸到的牌不能出");
    }
    expect(ownView?.drawnCard).toEqual(
      ownView?.hand.find((card) => card.id === drawnAction.cardId),
    );

    const guestMessages = guest.receive();
    const guestView = snapshotOf(guestMessages).match;
    expect(guestView?.phase).toBe("awaiting_play_drawn");
    expect(guestView?.currentPlayerId).toBe(hostPlayerId);
    // 别人的视图里没有 drawnCard 这个字段
    expect(guestView === undefined || !("drawnCard" in guestView)).toBe(true);
    expect(eventsOf(guestMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    server.close();
  });

  it("出刚摸到的那张牌：弃牌堆顶换新，事件带这张牌", () => {
    const { server, host, hostPlayerId, hostView } = createMatchRoom(
      HOST_DRAW_PLAYABLE_SEED,
    );
    host.send({ type: "draw" });
    const drawnView = snapshotOf(host.receive()).match;
    const drawnAction = drawnView?.legalActions[0];
    if (drawnAction?.type !== "play_drawn") {
      throw new Error("种子前提不成立：摸到的牌不能出");
    }
    const drawnCard = drawnView?.hand.find(
      (card) => card.id === drawnAction.cardId,
    );

    host.send({ type: "play_drawn", cardId: drawnAction.cardId });
    const hostMessages = host.receive();
    const ownView = snapshotOf(hostMessages).match;
    expect(ownView?.phase).toBe("awaiting_play");
    expect(ownView?.discardTop).toEqual(drawnCard);
    expect(ownView?.hand).toHaveLength(hostView.hand.length);
    expect(eventsOf(hostMessages)).toEqual([
      { type: "played", playerId: hostPlayerId, card: drawnCard },
    ]);
    server.close();
  });

  it("放弃出刚摸到的那张牌：手牌保留，这次变化没有事件", () => {
    const { server, host, hostPlayerId, hostView } = createMatchRoom(
      HOST_DRAW_PLAYABLE_SEED,
    );
    host.send({ type: "draw" });
    host.receive();

    host.send({ type: "keep_drawn" });
    const hostMessages = host.receive();
    expect(hostMessages).toHaveLength(1);
    const snapshotMessage = hostMessages[0];
    if (snapshotMessage?.type !== "room_snapshot") {
      throw new Error("没有收到房间快照");
    }
    // 没有新事件时不带 events 字段
    expect("events" in snapshotMessage).toBe(false);
    const ownView = snapshotMessage.room.match;
    expect(ownView?.phase).toBe("awaiting_play");
    expect(ownView?.currentPlayerId).not.toBe(hostPlayerId);
    expect(
      ownView?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(hostView.hand.length + 1);
    server.close();
  });

  it("没轮到的人出牌收到还没轮到你，对局状态不变，其他人收不到新快照", () => {
    const { server, host, guest, guestView } = createMatchRoom(HOST_FIRST_SEED);
    // 种子前提：房主先手，轮不到小明
    expect(guestView.currentPlayerId).not.toBe(guestView.players[1]?.playerId);
    const cardId = guestView.hand[0]?.id ?? "red-9-9";

    guest.send({ type: "play", cardId });
    expect(guest.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "还没轮到你",
      },
    ]);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("出不能出的牌收到这张牌现在不能出，之后合法动作照常可用", () => {
    const { server, host, hostView } = createMatchRoom(HOST_FIRST_SEED);
    const playable = new Set(
      hostView.legalActions
        .filter((action) => action.type === "play")
        .map((action) => (action.type === "play" ? action.cardId : "")),
    );
    const blocked = hostView.hand.find((card) => !playable.has(card.id));
    if (blocked === undefined) {
      throw new Error("种子前提不成立：手里全是能出的牌");
    }

    host.send({ type: "play", cardId: blocked.id });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "这张牌现在不能出",
      },
    ]);

    // 被拒后状态不变：合法动作照常成功，手牌少一张
    const play = hostView.legalActions.find((action) => action.type === "play");
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主没有可出的数字牌");
    }
    host.send({ type: "play", cardId: play.cardId });
    const room = snapshotOf(host.receive());
    expect(room.match?.hand).toHaveLength(hostView.hand.length - 1);
    server.close();
  });

  it("出不存在或不属于他的牌收到没有这张牌", () => {
    const { server, host } = createMatchRoom(HOST_FIRST_SEED);
    host.send({ type: "play", cardId: "no-such-card" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "没有这张牌",
      },
    ]);
    server.close();
  });

  it("房间不在对局中时发动作收到现在不能这样操作", () => {
    const server = createServer(HOST_FIRST_SEED);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    host.receive();
    host.send({ type: "add_ai" });
    host.receive();

    host.send({ type: "draw" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "现在不能这样操作",
      },
    ]);
    server.close();
  });

  it("不在任何房间里发动作收到现在不能这样操作", () => {
    const server = createServer(HOST_FIRST_SEED);
    const client = server.connect();
    client.send({ type: "draw" });
    expect(client.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "现在不能这样操作",
      },
    ]);
    server.close();
  });
});

interface HumanMatchRoom {
  server: TestServer;
  clock: FakeClock;
  host: FakeClient;
  guest: FakeClient;
  roomCode: string;
  hostPlayerId: string;
  guestPlayerId: string;
  hostView: MatchView;
  guestView: MatchView;
  /** 开局那次广播的完整消息（含 serverTime、turnDeadline），供时间字段断言用 */
  openingHostMessages: ServerMessage[];
}

/** 建一个「房主 + 小明」的两真人房间并开始对局（没有 AI），返回开局后的对局视图 */
function createHumanMatchRoom(
  seed: number,
  options?: { turnTimerMs?: number; heartbeatTimeoutMs?: number },
): HumanMatchRoom {
  const clock = createFakeClock();
  const server = createTestServer({
    clock,
    random: createFakeRandomSource(seed),
    turnTimerMs: options?.turnTimerMs,
    heartbeatTimeoutMs: options?.heartbeatTimeoutMs,
  });
  const host = server.connect();
  host.send({ type: "create_room", nickname: "房主" });
  const roomCode = snapshotOf(host.receive()).roomCode;
  const guest = server.connect();
  guest.send({ type: "join_room", roomCode, nickname: "小明" });
  guest.receive();
  host.receive();
  host.send({ type: "start_match" });
  const hostOpening = host.receive();
  const hostRoom = snapshotOf(hostOpening);
  const guestRoom = snapshotOf(guest.receive());
  const hostView = hostRoom.match;
  const guestView = guestRoom.match;
  if (hostView === undefined || guestView === undefined) {
    throw new Error("开局后没有对局视图");
  }
  return {
    server,
    clock,
    host,
    guest,
    roomCode,
    hostPlayerId: hostRoom.you.playerId,
    guestPlayerId: guestRoom.you.playerId,
    hostView,
    guestView,
    openingHostMessages: hostOpening,
  };
}

describe("等待选择与等待摸牌回应", () => {
  /** 种子 86：开局首张是万能牌 wild-4，起始玩家是房主（两名真人） */
  const OPENING_WILD_SEED = 86;
  /** 种子 102：房主先手，第一个合法动作是出 +4（两名真人） */
  const HOST_PLUS4_SEED = 102;

  it("真人出万能牌后选颜色：颜色落地，双方收到 color_chosen，等待选择解除", () => {
    const { server, host, guest, hostPlayerId, hostView, guestView } =
      createHumanMatchRoom(OPENING_WILD_SEED);
    // 种子前提：开局翻出万能牌，轮到房主选颜色
    expect(hostView.phase).toBe("awaiting_choice");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    expect(hostView.currentColor).toBe(null);
    expect(guestView.currentColor).toBe(null);
    const choice = hostView.legalActions[0];
    expect(choice).toEqual({
      type: "choose_color",
      color: "red",
    });

    host.send({ type: "choose_color", color: "green" });
    const hostMessages = host.receive();
    const hostRoom = snapshotOf(hostMessages);
    // 选完颜色仍由起始玩家先出牌（首张万能牌不轮转）
    expect(hostRoom.match?.phase).toBe("awaiting_play");
    expect(hostRoom.match?.currentPlayerId).toBe(hostPlayerId);
    expect(hostRoom.match?.currentColor).toBe("green");
    expect(eventsOf(hostMessages)).toEqual([
      { type: "color_chosen", playerId: hostPlayerId, color: "green" },
    ]);

    const guestMessages = guest.receive();
    const guestRoom = snapshotOf(guestMessages);
    expect(guestRoom.match?.phase).toBe("awaiting_play");
    expect(guestRoom.match?.currentColor).toBe("green");
    expect(eventsOf(guestMessages)).toEqual([
      { type: "color_chosen", playerId: hostPlayerId, color: "green" },
    ]);
    server.close();
  });

  it("真人被 +4 指到后接受摸牌：摸 4 张、失去回合，轮回出牌者", () => {
    const room = createHumanMatchRoom(HOST_PLUS4_SEED);
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } = room;
    // 种子前提：房主先手，第一个合法动作是出 +4
    const play = hostView.legalActions[0];
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主的第一个合法动作不是出牌");
    }
    const plusFour = hostView.hand.find((card) => card.id === play.cardId);
    if (plusFour?.kind !== "wild_draw_four") {
      throw new Error("种子前提不成立：打出的不是 +4");
    }

    host.send({ type: "play", cardId: play.cardId });
    const chosenRoom = snapshotOf(host.receive());
    expect(chosenRoom.match?.phase).toBe("awaiting_choice");
    host.send({ type: "choose_color", color: "blue" });
    const afterChoice = snapshotOf(host.receive());
    // +4 选完颜色后轮到小明，他进入等待摸牌回应
    expect(afterChoice.match?.phase).toBe("awaiting_draw_response");
    expect(afterChoice.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterChoice.match?.currentColor).toBe("blue");
    // 视图新增 canChallenge：这是出 +4 的房主自己的视图，不能质疑
    expect(afterChoice.match?.pendingDraw).toEqual({
      count: 4,
      canChallenge: false,
    });
    guest.receive();

    guest.send({ type: "accept_draw" });
    const guestMessages = guest.receive();
    const guestRoom = snapshotOf(guestMessages);
    // 摸了 4 张并失去回合：轮到房主等待出牌
    expect(guestRoom.match?.phase).toBe("awaiting_play");
    expect(guestRoom.match?.currentPlayerId).toBe(hostPlayerId);
    expect(guestRoom.match?.pendingDraw).toBeUndefined();
    expect(eventsOf(guestMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    const guestSeat = guestRoom.match?.players.find(
      (seat) => seat.playerId === guestPlayerId,
    );
    const guestCountBefore = hostView.players.find(
      (seat) => seat.playerId === guestPlayerId,
    )?.handCount;
    expect(guestSeat?.handCount).toBe((guestCountBefore ?? 0) + 4);

    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    expect(snapshotOf(hostMessages).match?.currentPlayerId).toBe(hostPlayerId);
    server.close();
  });

  it("choose_color 的颜色不是四种颜色之一：收到 invalid_message，选色没有落地", () => {
    const { server, host, guest, hostPlayerId } =
      createHumanMatchRoom(OPENING_WILD_SEED);
    host.sendRaw('{"type":"choose_color","color":"purple"}');
    expect(host.receive()).toEqual([
      { type: "error", code: "invalid_message", message: expect.any(String) },
    ]);
    // 没有广播：对方没有收到新快照
    expect(guest.receive()).toEqual([]);
    // 随后的合法选色证明状态停在等待选择：只有一次 color_chosen，颜色就是这一次选的
    host.send({ type: "choose_color", color: "green" });
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "color_chosen", playerId: hostPlayerId, color: "green" },
    ]);
    server.close();
  });

  it("不在等待选择/等待摸牌回应阶段发这两个动作：收到 illegal_action，状态不变", () => {
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } =
      createHumanMatchRoom(OPENING_WILD_SEED);
    // 种子前提：开局翻出万能牌，轮到房主选颜色
    expect(hostView.phase).toBe("awaiting_choice");
    // 还在等待选择时，轮不到小明：choose_color 被拒
    guest.send({ type: "choose_color", color: "green" });
    expect(guest.receive()).toEqual([
      { type: "error", code: "illegal_action", message: expect.any(String) },
    ]);
    // 房主选完颜色进入等待出牌
    host.send({ type: "choose_color", color: "green" });
    const afterChoice = snapshotOf(host.receive());
    expect(afterChoice.match?.phase).toBe("awaiting_play");
    guest.receive();
    const play = afterChoice.match?.legalActions.find(
      (action) => action.type === "play",
    );
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主选色后没有可出的牌");
    }
    const playedCard = afterChoice.match?.hand.find(
      (card) => card.id === play.cardId,
    );

    // 等待出牌阶段再发 choose_color 被拒
    host.send({ type: "choose_color", color: "red" });
    expect(host.receive()).toEqual([
      { type: "error", code: "illegal_action", message: expect.any(String) },
    ]);
    // 小明在对方的等待出牌阶段发 accept_draw 同样被拒
    guest.send({ type: "accept_draw" });
    expect(guest.receive()).toEqual([
      { type: "error", code: "illegal_action", message: expect.any(String) },
    ]);
    // 双方都没有收到新快照：对局状态没变
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    // 房主接着出的正是选色后快照里列出的那张牌：事件只有一张 played，
    // 说明之前被拒的动作都没有落地
    host.send({ type: "play", cardId: play.cardId });
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "played", playerId: hostPlayerId, card: playedCard },
    ]);
    expect(snapshotOf(hostMessages).match?.currentPlayerId).toBe(guestPlayerId);
    server.close();
  });
});

describe("质疑", () => {
  /** 种子 102：房主先手，第一个合法动作是出 +4，手里没有当前颜色的牌（质疑必败） */
  const HOST_PLUS4_SEED = 102;
  /**
   * 种子 152：房主先手、当前颜色蓝；房主先出一张蓝数字牌，客人摸一张摸到的
   * 不能出、回合交回，房主再出 +4（选红）——他手里仍留有蓝牌，质疑成功。
   * （旧种子 26 在规则审查修复后失效：它开局翻出的是蓝色跳过，首张跳过改为
   * 「跳过起始玩家」后起始玩家不再是房主，前提不成立；152 是 0-400 重扫出来的。）
   */
  const CHALLENGE_SUCCESS_SEED = 152;
  /** 等待阶段期限：30 秒，见 rooms.ts 的 TURN_TIMER_MS */
  const TURN_TIMER_MS = 30_000;
  // 心跳超时放大到 24 小时：推进时钟到期限到点时不被默认 30 秒心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

  /**
   * 把种子 26 的对局驱动到「客人面对可质疑的 +4」：房主出一张蓝牌、客人摸一张
   * （摸到的不能出，回合自动交回）、房主出 +4 并选红。返回房间和房主先出的
   * 那张蓝牌（质疑成功后它会回到弃牌堆顶）。
   */
  function driveToChallengeablePlusFour(options?: {
    heartbeatTimeoutMs?: number;
  }): { room: HumanMatchRoom; step1Card: MatchView["hand"][number] } {
    const room = createHumanMatchRoom(CHALLENGE_SUCCESS_SEED, options);
    const { host, guest, guestPlayerId, hostView } = room;
    expect(hostView.currentPlayerId).toBe(room.hostPlayerId);
    expect(hostView.currentColor).toBe("blue");
    const step1Action = hostView.legalActions.find((action) => {
      if (action.type !== "play") {
        return false;
      }
      const card = hostView.hand.find((entry) => entry.id === action.cardId);
      return (
        card !== undefined &&
        "color" in card &&
        card.color === hostView.currentColor &&
        card.kind !== "draw_two"
      );
    });
    if (step1Action?.type !== "play") {
      throw new Error("种子前提不成立：房主没有当前颜色的牌可出");
    }
    const step1Played = hostView.hand.find(
      (entry) => entry.id === step1Action.cardId,
    );
    if (step1Played === undefined) {
      throw new Error("种子前提不成立：要出的牌不在手牌里");
    }

    host.send({ type: "play", cardId: step1Action.cardId });
    const afterStep1 = snapshotOf(host.receive());
    expect(afterStep1.match?.discardTop).toEqual(step1Played);
    expect(afterStep1.match?.currentColor).toBe("blue");
    expect(afterStep1.match?.currentPlayerId).toBe(guestPlayerId);
    guest.receive();

    guest.send({ type: "draw" });
    const afterDraw = snapshotOf(guest.receive());
    // 种子前提：客人摸到的牌不能出，回合自动交回房主
    expect(afterDraw.match?.currentPlayerId).toBe(room.hostPlayerId);
    expect(afterDraw.match?.phase).toBe("awaiting_play");
    const hostAfterDraw = snapshotOf(host.receive());
    if (hostAfterDraw.match === undefined) {
      throw new Error("对局中快照没有对局视图");
    }
    const plusFour = hostAfterDraw.match.hand.find(
      (entry) => entry.kind === "wild_draw_four",
    );
    if (plusFour === undefined) {
      throw new Error("种子前提不成立：房主手里没有 +4 了");
    }
    host.send({ type: "play", cardId: plusFour.id });
    const afterPlay = snapshotOf(host.receive());
    expect(afterPlay.match?.phase).toBe("awaiting_choice");
    guest.receive();
    host.send({ type: "choose_color", color: "red" });
    const afterChoice = snapshotOf(host.receive());
    expect(afterChoice.match?.phase).toBe("awaiting_draw_response");
    expect(afterChoice.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterChoice.match?.pendingDraw).toEqual({
      count: 4,
      canChallenge: false,
    });
    guest.receive();
    return { room, step1Card: step1Played };
  }

  it("真人被 +4 指到后质疑成功：+4 回到出牌者手里、他摸 4 张，当前颜色恢复，质疑者照常行动", () => {
    const { room, step1Card } = driveToChallengeablePlusFour();
    const { server, host, guest, hostPlayerId, guestPlayerId } = room;

    guest.send({ type: "challenge" });
    const guestMessages = guest.receive();
    const guestRoom = snapshotOf(guestMessages);
    // 事件：谁质疑了谁、成功、+4 退回且当前颜色恢复为出 +4 之前的蓝、出牌者摸 4 张
    expect(eventsOf(guestMessages)).toEqual([
      {
        type: "challenged",
        challengerId: guestPlayerId,
        accusedId: hostPlayerId,
        success: true,
      },
      {
        type: "wild_draw_four_returned",
        playerId: hostPlayerId,
        color: "blue",
      },
      { type: "drew", playerId: hostPlayerId, count: 4 },
    ]);
    // 质疑者照常行动：轮到他，回到等待出牌
    expect(guestRoom.match?.phase).toBe("awaiting_play");
    expect(guestRoom.match?.currentPlayerId).toBe(guestPlayerId);
    // 当前颜色恢复为出 +4 之前的蓝，弃牌堆顶恢复为房主先出的那张蓝牌
    expect(guestRoom.match?.currentColor).toBe("blue");
    expect(guestRoom.match?.discardTop).toEqual(step1Card);
    expect(guestRoom.match?.pendingDraw).toBeUndefined();
    // 出牌者 6 张（出 +4 后）+1（收回）+4（摸）= 10 张；质疑者 8 张不变
    expect(guestRoom.match?.players.map((seat) => seat.handCount)).toEqual([
      10, 8,
    ]);
    // 摸牌堆 93 - 1（客人脚本里摸的那张）- 4（出牌者摸 4）
    expect(guestRoom.match?.drawPileCount).toBe(88);
    expect(guestRoom.match?.legalActions).not.toEqual([]);

    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual(eventsOf(guestMessages));
    expect(snapshotOf(hostMessages).match?.legalActions).toEqual([]);
    server.close();
  });

  it("真人被 +4 指到后质疑失败：质疑者摸 6 张、失去回合；+4 留在弃牌堆顶，当前颜色不变", () => {
    const room = createHumanMatchRoom(HOST_PLUS4_SEED);
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } = room;
    // 种子前提：房主先手，第一个合法动作是出 +4
    const play = hostView.legalActions[0];
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主的第一个合法动作不是出牌");
    }
    const plusFour = hostView.hand.find((card) => card.id === play.cardId);
    if (plusFour?.kind !== "wild_draw_four") {
      throw new Error("种子前提不成立：打出的不是 +4");
    }

    // 不在等待摸牌回应阶段：房主在等待出牌阶段发 challenge，被拒且状态不变
    host.send({ type: "challenge" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "现在不能这样操作",
      },
    ]);

    host.send({ type: "play", cardId: play.cardId });
    expect(snapshotOf(host.receive()).match?.phase).toBe("awaiting_choice");
    guest.receive();
    host.send({ type: "choose_color", color: "blue" });
    const afterChoice = snapshotOf(host.receive());
    expect(afterChoice.match?.phase).toBe("awaiting_draw_response");
    expect(afterChoice.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterChoice.match?.pendingDraw).toEqual({
      count: 4,
      canChallenge: false,
    });
    // 客人自己的视图里才是能质疑
    const guestRoom = snapshotOf(guest.receive());
    expect(guestRoom.match?.pendingDraw).toEqual({
      count: 4,
      canChallenge: true,
    });

    // 不轮到的玩家发 challenge：房主此时发被拒，客人没有收到任何新快照
    host.send({ type: "challenge" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "还没轮到你",
      },
    ]);
    expect(guest.receive()).toEqual([]);

    guest.send({ type: "challenge" });
    const guestMessages = guest.receive();
    const afterChallenge = snapshotOf(guestMessages);
    expect(eventsOf(guestMessages)).toEqual([
      {
        type: "challenged",
        challengerId: guestPlayerId,
        accusedId: hostPlayerId,
        success: false,
      },
      { type: "drew", playerId: guestPlayerId, count: 6 },
      // 质疑失败失去回合：规则引擎在这条路径上补发了被跳过的事件
      { type: "skipped", playerId: guestPlayerId },
    ]);
    // 质疑者摸 6 张并失去回合：两人局轮到出 +4 的房主
    expect(afterChallenge.match?.phase).toBe("awaiting_play");
    expect(afterChallenge.match?.currentPlayerId).toBe(hostPlayerId);
    // +4 留在弃牌堆顶，当前颜色不变
    expect(afterChallenge.match?.discardTop).toEqual({
      id: plusFour.id,
      kind: "wild_draw_four",
    });
    expect(afterChallenge.match?.currentColor).toBe("blue");
    expect(afterChallenge.match?.pendingDraw).toBeUndefined();
    // 质疑者 7 + 6 = 13 张；出牌者 6 张不变；摸牌堆 93-6
    expect(afterChallenge.match?.players.map((seat) => seat.handCount)).toEqual(
      [6, 13],
    );
    expect(afterChallenge.match?.drawPileCount).toBe(87);
    expect(afterChallenge.match?.legalActions).toEqual([]);

    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual(eventsOf(guestMessages));
    expect(snapshotOf(hostMessages).match?.legalActions).not.toEqual([]);
    server.close();
  });

  it("可以质疑的真人期限到点：服务器代为接受摸牌而不是质疑，事件里没有 challenged", () => {
    const { room } = driveToChallengeablePlusFour({
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const { server, clock, host, guest, guestPlayerId, hostPlayerId } = room;
    const guestCountBefore = 8;

    clock.advance(TURN_TIMER_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    clock.advance(1);
    const hostMessages = host.receive();
    // 期限到点是接受摸牌：摸 4 张并失去回合，不是质疑（没有 challenged 事件）
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    const hostRoom = snapshotOf(hostMessages);
    expect(hostRoom.match?.phase).toBe("awaiting_play");
    expect(hostRoom.match?.currentPlayerId).toBe(hostPlayerId);
    expect(hostRoom.match?.pendingDraw).toBeUndefined();
    const guestMessages = guest.receive();
    expect(eventsOf(guestMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    const guestRoom = snapshotOf(guestMessages);
    expect(guestRoom.match?.currentPlayerId).toBe(hostPlayerId);
    const guestCount = guestRoom.match?.players.find(
      (seat) => seat.playerId === guestPlayerId,
    )?.handCount;
    expect(guestCount).toBe(guestCountBefore + 4);
    server.close();
  });
});

describe("等待阶段的期限", () => {
  /** 种子 86：开局首张是万能牌 wild-4，起始玩家是房主（两名真人） */
  const OPENING_WILD_SEED = 86;
  /** 种子 102：房主先手，第一个合法动作是出 +4（两名真人） */
  const HOST_PLUS4_SEED = 102;
  /** 种子 25：单人房开局首张是万能牌，起始玩家是房主 */
  const SOLO_OPENING_WILD_SEED = 25;
  /** 种子 13：单人房房主脚本动作，几步内被 AI 的 +4 指到（等待摸牌回应） */
  const SOLO_PLUS4_VICTIM_SEED = 13;
  /** 等待阶段期限：30 秒，见 rooms.ts 的 TURN_TIMER_MS */
  const TURN_TIMER_MS = 30_000;
  /** 自动行动延迟：1.5 秒，见 rooms.ts 的 AUTO_ACTION_DELAY_MS */
  const AUTO_ACTION_DELAY_MS = 1500;
  // 心跳超时放大到 24 小时：推进时钟时不被默认 30 秒心跳超时打断（连接被
  // 关闭会让座位转托管、作废等待阶段期限，干扰本组的断言）
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

  /** 种子 86 开局时房主的手牌：红 2、黄 1、绿 1、蓝 3，期限到点自动选色应选蓝 */
  const HOST_AUTO_COLOR = "blue";

  /** 把「房主出 +4 并选色」驱动到小明进入等待摸牌回应 */
  function driveToDrawResponse(): HumanMatchRoom {
    const room = createHumanMatchRoom(HOST_PLUS4_SEED, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const { host, guest, hostView } = room;
    const play = hostView.legalActions[0];
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主的第一个合法动作不是出牌");
    }
    host.send({ type: "play", cardId: play.cardId });
    expect(snapshotOf(host.receive()).match?.phase).toBe("awaiting_choice");
    host.send({ type: "choose_color", color: "blue" });
    const afterChoice = snapshotOf(host.receive());
    expect(afterChoice.match?.phase).toBe("awaiting_draw_response");
    guest.receive();
    return room;
  }

  it("等待选择的真人 30 秒没选：服务器按 AI 的规则代选，自动选了手里最多的颜色", () => {
    const { server, clock, host, guest, hostPlayerId, hostView } =
      createHumanMatchRoom(OPENING_WILD_SEED, {
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      });
    expect(hostView.phase).toBe("awaiting_choice");

    clock.advance(TURN_TIMER_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    clock.advance(1);
    const hostMessages = host.receive();
    const hostRoom = snapshotOf(hostMessages);
    expect(eventsOf(hostMessages)).toEqual([
      { type: "color_chosen", playerId: hostPlayerId, color: HOST_AUTO_COLOR },
    ]);
    expect(hostRoom.match?.currentColor).toBe(HOST_AUTO_COLOR);
    // 选完仍由起始玩家先出牌：推进 1.5 秒没有其他动作（他的新期限在 30 秒后）
    expect(hostRoom.match?.phase).toBe("awaiting_play");
    expect(hostRoom.match?.currentPlayerId).toBe(hostPlayerId);
    const guestMessages = guest.receive();
    expect(eventsOf(guestMessages)).toEqual([
      { type: "color_chosen", playerId: hostPlayerId, color: HOST_AUTO_COLOR },
    ]);
    expect(snapshotOf(guestMessages).match?.currentColor).toBe(HOST_AUTO_COLOR);
    clock.advance(AUTO_ACTION_DELAY_MS);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    server.close();
  });

  it("期限时长可以注入：注入 5 秒时到点即代选，期限前没有任何动作", () => {
    const { server, clock, host, guest, hostPlayerId } = createHumanMatchRoom(
      OPENING_WILD_SEED,
      { turnTimerMs: 5000, heartbeatTimeoutMs: HEARTBEAT_NEVER_MS },
    );
    clock.advance(4999);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    clock.advance(1);
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "color_chosen", playerId: hostPlayerId, color: HOST_AUTO_COLOR },
    ]);
    server.close();
  });

  it("期限到点代选颜色后进入等待出牌：排新的 30 秒期限，到点代为摸牌", () => {
    const { server, clock, host, guest, hostPlayerId, guestPlayerId } =
      createHumanMatchRoom(OPENING_WILD_SEED, {
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      });
    // 开局首张万能牌：房主等待选择，期限 30 秒
    clock.advance(TURN_TIMER_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    // 到点自动选色：选完进入等待出牌，期限从选色时刻重新起算
    clock.advance(1);
    const chosen = snapshotMessageOf(host.receive());
    expect(chosen.serverTime).toBe(TURN_TIMER_MS);
    expect(chosen.turnDeadline).toBe(2 * TURN_TIMER_MS);
    guest.receive();

    // 期限前 1 毫秒没有动作
    clock.advance(TURN_TIMER_MS - 1);
    expect(host.receive()).toEqual([]);

    // 新期限到点：代为摸一张并放弃出摸到的牌，回合交给小明
    clock.advance(1);
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    expect(snapshotOf(hostMessages).match?.currentPlayerId).toBe(guestPlayerId);
    server.close();
  });

  it("等待摸牌回应的真人 30 秒没回应：服务器代为接受摸牌，摸 4 张并失去回合", () => {
    const {
      server,
      clock,
      host,
      guest,
      hostPlayerId,
      guestPlayerId,
      hostView,
    } = driveToDrawResponse();
    const guestCountBefore = hostView.players.find(
      (seat) => seat.playerId === guestPlayerId,
    )?.handCount;

    clock.advance(TURN_TIMER_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    clock.advance(1);
    const hostMessages = host.receive();
    const hostRoom = snapshotOf(hostMessages);
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    // 小明摸了 4 张并失去回合：轮到房主等待出牌
    expect(hostRoom.match?.phase).toBe("awaiting_play");
    expect(hostRoom.match?.currentPlayerId).toBe(hostPlayerId);
    expect(hostRoom.match?.pendingDraw).toBeUndefined();
    const guestMessages = guest.receive();
    expect(eventsOf(guestMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    const guestRoom = snapshotOf(guestMessages);
    expect(guestRoom.match?.currentPlayerId).toBe(hostPlayerId);
    const guestCountAfter = guestRoom.match?.players.find(
      (seat) => seat.playerId === guestPlayerId,
    )?.handCount;
    expect(guestCountAfter).toBe((guestCountBefore ?? 0) + 4);
    server.close();
  });

  it("真人在期限内自己提交了动作：旧阶段的定时器作废，轮到下一位重新计时", () => {
    const { server, clock, host, guest, hostPlayerId, guestPlayerId } =
      driveToDrawResponse();
    guest.send({ type: "accept_draw" });
    // 小明自己接受摸牌：摸 4 张，轮到房主等待出牌
    const guestMessages = guest.receive();
    expect(eventsOf(guestMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    expect(snapshotOf(guestMessages).match?.currentPlayerId).not.toBe(
      guestPlayerId,
    );
    host.receive();
    // 小明等待摸牌回应的旧定时器必须已经作废：推进后他没有第二次代作；
    // 轮到房主的是他自己的回合期限：到点代为摸一张并交给下一位
    clock.advance(TURN_TIMER_MS + AUTO_ACTION_DELAY_MS);
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    expect(snapshotOf(hostMessages).match?.currentPlayerId).toBe(guestPlayerId);
    server.close();
  });

  it("单机的房间不计时：等待选择和等待摸牌回应里推进时钟都没有动作", () => {
    const room = createSoloMatchRoom(SOLO_OPENING_WILD_SEED, 1, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const { server, clock, host, hostView, hostPlayerId } = room;
    expect(hostView.phase).toBe("awaiting_choice");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);

    clock.advance(TURN_TIMER_MS + AUTO_ACTION_DELAY_MS);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("单机的房间不计时：被 +4 指到后期限到点也不会被代为接受摸牌", () => {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(SOLO_PLUS4_VICTIM_SEED),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive());
    host.receive();
    const hostPlayerId = roomCode.you.playerId;
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "start_match" });
    let view = snapshotOf(host.receive()).match;
    if (view === undefined) {
      throw new Error("开局后没有对局视图");
    }
    // 脚本驱动到房主进入等待摸牌回应
    let guard = 0;
    while (
      view.phase !== "finished" &&
      view.phase !== "awaiting_draw_response" &&
      guard < 20
    ) {
      guard += 1;
      if (view.currentPlayerId === hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("轮到房主但没有合法动作");
        }
        sendActionMessage(host, action);
      } else {
        clock.advance(AUTO_ACTION_DELAY_MS);
      }
      const next = snapshotOf(host.receive()).match;
      if (next === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = next;
    }
    expect(view.phase).toBe("awaiting_draw_response");

    clock.advance(TURN_TIMER_MS + AUTO_ACTION_DELAY_MS);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("等待摸牌回应轮到断线真人：托管代为接受摸牌，期限到点上没有第二次动作", () => {
    const { server, clock, host, guest, guestPlayerId } = driveToDrawResponse();
    // 被指到的小明断线：座位保留，托管接管他的等待摸牌回应
    guest.close();
    host.receive();

    clock.advance(AUTO_ACTION_DELAY_MS);
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: guestPlayerId, count: 4 },
    ]);
    // 托管交回回合：轮到在线的房主，此后到期限到点为止没有任何第二次动作
    expect(snapshotOf(hostMessages).match?.currentPlayerId).not.toBe(
      guestPlayerId,
    );
    clock.advance(5000);
    expect(host.receive()).toEqual([]);
    server.close();
  });
});

describe("响应窗口", () => {
  /**
   * 种子 9：两真人房（房主 + 小明）用「真人各发自己视图里的第一个合法动作」
   * 驱动 11 步到第一个响应窗口：房主打出倒数第二张（数字牌），窗口牌是数字牌。
   */
  const UNO_PENDING_WINDOW_SEED = 9;
  /** 种子 14：两真人房开局轮到房主等待出牌，且第一个合法动作是出数字牌 */
  const JUMP_IN_SEED = 14;
  /**
   * 种子 57：两真人房开局轮到房主，他的合法动作里有能出的数字 7。
   *（旧种子 6 在「开局首张 +2/两人局反转作用于起始玩家」修复后先手变了，
   * 换种子重扫。）
   */
  const SWAP_SEED = 57;
  /** 响应窗口时长（有 UNO 要报）：3 秒，见 rooms.ts 的 UNO_PENDING_WINDOW_TIMEOUT_MS */
  const UNO_PENDING_WINDOW_MS = 3_000;
  /** 跳牌窗口时长：2 秒（没有 UNO 要报），见 rooms.ts 的 JUMP_IN_WINDOW_TIMEOUT_MS */
  const JUMP_IN_WINDOW_MS = 2_000;
  /** 期限时长：30 秒，见 rooms.ts 的 TURN_TIMER_MS */
  const TURN_TIMER_MS = 30_000;
  // 心跳超时放大到 24 小时：推进时钟时不被默认 30 秒心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

  interface WindowRoom {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    guest: FakeClient;
    roomCode: string;
    hostPlayerId: string;
    guestPlayerId: string;
    hostView: MatchView;
    guestView: MatchView;
  }

  /**
   * 建一个「房主 + 小明」两真人房间并开始对局；可设房规。
   * 限流容量放大：驱动一整段对局要连发几十条消息，限流不是本组的被测行为。
   */
  function createWindowRoom(
    seed: number,
    options?: { houseRules?: HouseRules },
  ): WindowRoom {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(seed),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      rateLimit: { capacity: 1000, refillPerSecond: 1000 },
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    if (options?.houseRules !== undefined) {
      host.send({ type: "set_house_rules", houseRules: options.houseRules });
      host.receive();
      guest.receive();
    }
    host.send({ type: "start_match" });
    const hostRoom = snapshotOf(host.receive());
    const guestRoom = snapshotOf(guest.receive());
    const hostView = hostRoom.match;
    const guestView = guestRoom.match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    return {
      server,
      clock,
      host,
      guest,
      roomCode,
      hostPlayerId: hostRoom.you.playerId,
      guestPlayerId: guestRoom.you.playerId,
      hostView,
      guestView,
    };
  }

  /**
   * 两真人轮流发各自最新视图里的第一个合法动作（窗口动作也照发），直到打出
   * 倒数第二张开出响应窗口；返回窗口打开那一刻双方的视图和最后一批消息。
   */
  function driveToPendingWindow(seed: number): {
    room: WindowRoom;
    hostView: MatchView;
    guestView: MatchView;
    hostMessages: ServerMessage[];
    guestMessages: ServerMessage[];
  } {
    const room = createWindowRoom(seed);
    const { host, guest } = room;
    let hostView = room.hostView;
    let guestView = room.guestView;
    let hostMessages: ServerMessage[] = [];
    let guestMessages: ServerMessage[] = [];
    let guard = 0;
    while (hostView.phase !== "response_window" && guard < 60) {
      guard += 1;
      if (hostView.phase === "finished") {
        throw new Error("没到响应窗口对局就结束了");
      }
      const isHost = hostView.currentPlayerId === room.hostPlayerId;
      const actorView = isHost ? hostView : guestView;
      const action = actorView.legalActions[0];
      if (action === undefined) {
        throw new Error("轮到真人但没有合法动作");
      }
      sendActionMessage(isHost ? host : guest, action);
      hostMessages = host.receive();
      guestMessages = guest.receive();
      const nextHostView = snapshotOf(hostMessages).match;
      const nextGuestView = snapshotOf(guestMessages).match;
      if (nextHostView === undefined || nextGuestView === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      hostView = nextHostView;
      guestView = nextGuestView;
    }
    if (hostView.phase !== "response_window") {
      throw new Error("没有驱动到响应窗口");
    }
    return { room, hostView, guestView, hostMessages, guestMessages };
  }

  it("真人打出倒数第二张开出 3 秒响应窗口：窗口期间下一位被拒，到期结算并开始下一位的 30 秒期限", () => {
    const { room, hostView, guestView, hostMessages, guestMessages } =
      driveToPendingWindow(UNO_PENDING_WINDOW_SEED);
    const { server, clock, host, guest, hostPlayerId, guestPlayerId } = room;
    // 窗口信息：出牌者是房主、还没报、不是跳牌窗口、有 UNO 要报
    expect(hostView.phase).toBe("response_window");
    expect(hostView.responseWindow).toEqual({
      playerId: hostPlayerId,
      unoCalled: false,
      jumpIn: false,
      unoPending: true,
    });
    // 种子前提：窗口牌是数字牌（到期结算就是轮到下一位）
    expect(hostView.discardTop.kind).toBe("number");
    expect(hostView.legalActions).toEqual([{ type: "call_uno" }]);
    // 窗口期间不排回合计时：快照的 turnDeadline 是 null
    expect(snapshotMessageOf(hostMessages).turnDeadline).toBeNull();
    expect(snapshotMessageOf(guestMessages).turnDeadline).toBeNull();

    // 窗口期间下一位真人摸牌被拒，状态不变
    guest.send({ type: "draw" });
    expect(guest.receive()).toEqual([
      { type: "error", code: "illegal_action", message: "现在不能这样操作" },
    ]);
    expect(host.receive()).toEqual([]);
    // 窗口期间下一位真人出牌（跳牌房规关闭）同样被拒
    const guestCard = guestView.hand[0];
    if (guestCard === undefined) {
      throw new Error("种子前提不成立：小明没有手牌");
    }
    guest.send({ type: "play", cardId: guestCard.id });
    expect(guest.receive()).toEqual([
      { type: "error", code: "illegal_action", message: "现在不能这样操作" },
    ]);
    expect(host.receive()).toEqual([]);

    // 到期前 1 毫秒没有任何变化
    clock.advance(UNO_PENDING_WINDOW_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    // 到期：窗口关闭并结算这张数字牌（轮到下一位），没有 UNO 惩罚
    clock.advance(1);
    const expiredHostMessages = host.receive();
    const afterExpire = snapshotOf(expiredHostMessages);
    expect(afterExpire.match?.phase).toBe("awaiting_play");
    expect(afterExpire.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterExpire.match?.responseWindow).toBeUndefined();
    expect(afterExpire.match?.discardTop).toEqual(hostView.discardTop);
    expect(
      afterExpire.match?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(1);
    expect("events" in snapshotMessageOf(expiredHostMessages)).toBe(false);
    const expiredGuestMessages = guest.receive();
    expect(snapshotOf(expiredGuestMessages).match?.currentPlayerId).toBe(
      guestPlayerId,
    );
    // 窗口结束、轮到在线真人：他的 30 秒期限从这一刻开始算
    const guestSnapshot = snapshotMessageOf(expiredGuestMessages);
    expect(guestSnapshot.serverTime).toBe(UNO_PENDING_WINDOW_MS);
    expect(guestSnapshot.turnDeadline).toBe(
      UNO_PENDING_WINDOW_MS + TURN_TIMER_MS,
    );
    server.close();
  });

  it("出牌者报 UNO：窗口立即关闭并结算，窗口定时器不再触发", () => {
    const { room, hostView } = driveToPendingWindow(UNO_PENDING_WINDOW_SEED);
    const { server, clock, host, guest, hostPlayerId, guestPlayerId } = room;
    host.receive();
    guest.receive();
    host.send({ type: "call_uno" });
    const hostMessages = host.receive();
    // 事件只有 uno_called；跳牌房规关闭时报了就安全，窗口立即关闭并结算
    expect(eventsOf(hostMessages)).toEqual([
      { type: "uno_called", playerId: hostPlayerId },
    ]);
    const afterCall = snapshotOf(hostMessages);
    expect(afterCall.match?.phase).toBe("awaiting_play");
    expect(afterCall.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterCall.match?.responseWindow).toBeUndefined();
    expect(afterCall.match?.discardTop).toEqual(hostView.discardTop);
    expect(
      afterCall.match?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(1);
    guest.receive();

    // 窗口定时器已取消：原本 3 秒到点的那次触发不再发生
    clock.advance(UNO_PENDING_WINDOW_MS);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    server.close();
  });

  it("另一名真人抓 UNO 成功：出牌者罚摸 2 张，窗口关闭并结算", () => {
    const { room, hostView } = driveToPendingWindow(UNO_PENDING_WINDOW_SEED);
    const { server, clock, host, guest, hostPlayerId, guestPlayerId } = room;
    host.receive();
    guest.receive();
    guest.send({ type: "catch_uno", targetPlayerId: hostPlayerId });
    const guestMessages = guest.receive();
    expect(eventsOf(guestMessages)).toEqual([
      { type: "uno_caught", playerId: hostPlayerId, byPlayerId: guestPlayerId },
      { type: "drew", playerId: hostPlayerId, count: 2 },
    ]);
    const afterCatch = snapshotOf(guestMessages);
    // 窗口立即关闭并结算这张数字牌（轮到下一位）
    expect(afterCatch.match?.phase).toBe("awaiting_play");
    expect(afterCatch.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterCatch.match?.responseWindow).toBeUndefined();
    expect(afterCatch.match?.discardTop).toEqual(hostView.discardTop);
    expect(
      afterCatch.match?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(3);
    expect(
      snapshotOf(host.receive()).match?.players.find(
        (seat) => seat.playerId === hostPlayerId,
      )?.handCount,
    ).toBe(3);

    // 窗口定时器已取消：原本 3 秒到点的那次触发不再发生
    clock.advance(UNO_PENDING_WINDOW_MS);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    server.close();
  });

  it("不合法的窗口动作：各自收到 illegal_action，状态不变", () => {
    const { room } = driveToPendingWindow(UNO_PENDING_WINDOW_SEED);
    const { server, host, guest, hostPlayerId } = room;
    // 不是出牌者的真人报 UNO：拒绝且不广播
    guest.send({ type: "call_uno" });
    expect(guest.receive()).toEqual([
      { type: "error", code: "illegal_action", message: "现在不能这样操作" },
    ]);
    expect(host.receive()).toEqual([]);
    // 出牌者抓自己：拒绝且不广播
    host.send({ type: "catch_uno", targetPlayerId: hostPlayerId });
    expect(host.receive()).toEqual([
      { type: "error", code: "illegal_action", message: "现在不能这样操作" },
    ]);
    expect(guest.receive()).toEqual([]);
    // 状态不变：窗口仍开着，出牌者照样能报
    host.send({ type: "call_uno" });
    expect(eventsOf(host.receive())).toEqual([
      { type: "uno_called", playerId: hostPlayerId },
    ]);
    server.close();
  });

  it("不在窗口期间发报/抓 UNO、不在选对象阶段选换牌对象：收到 illegal_action，状态不变", () => {
    const room = createWindowRoom(UNO_PENDING_WINDOW_SEED);
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } = room;
    // 种子前提：开局还不是响应窗口
    expect(hostView.phase).not.toBe("response_window");
    const play = hostView.legalActions[0];
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主的第一个合法动作不是出牌");
    }
    const playedCard = hostView.hand.find((card) => card.id === play.cardId);
    if (playedCard === undefined) {
      throw new Error("种子前提不成立：要出的牌不在手牌里");
    }

    host.send({ type: "call_uno" });
    expect(host.receive()).toEqual([
      { type: "error", code: "illegal_action", message: "现在不能这样操作" },
    ]);
    guest.send({ type: "catch_uno", targetPlayerId: hostPlayerId });
    expect(guest.receive()).toEqual([
      { type: "error", code: "illegal_action", message: "现在不能这样操作" },
    ]);
    host.send({ type: "choose_swap_target", targetPlayerId: guestPlayerId });
    expect(host.receive()).toEqual([
      { type: "error", code: "illegal_action", message: "现在不能这样操作" },
    ]);
    expect(guest.receive()).toEqual([]);

    // 状态不变：正常的出牌照常被接受，弃牌堆顶就是刚出的那张
    host.send({ type: "play", cardId: play.cardId });
    expect(snapshotOf(host.receive()).match?.discardTop).toEqual(playedCard);
    guest.receive();
    server.close();
  });

  it("跳牌房规开启时打出数字牌开出 2 秒窗口：不到 2 秒没有任何变化，到期轮到下一位", () => {
    const room = createWindowRoom(JUMP_IN_SEED, {
      houseRules: { stacking: false, sevenZero: false, jumpIn: true },
    });
    const {
      server,
      clock,
      host,
      guest,
      hostPlayerId,
      guestPlayerId,
      hostView,
    } = room;
    // 种子前提：开局轮到房主且第一个合法动作是出数字牌
    expect(hostView.phase).toBe("awaiting_play");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const play = hostView.legalActions[0];
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主的第一个合法动作不是出牌");
    }
    const playedCard = hostView.hand.find((card) => card.id === play.cardId);
    if (playedCard === undefined || playedCard.kind !== "number") {
      throw new Error("种子前提不成立：打出的不是数字牌");
    }

    host.send({ type: "play", cardId: play.cardId });
    const hostMessages = host.receive();
    const windowRoom = snapshotOf(hostMessages);
    expect(windowRoom.match?.phase).toBe("response_window");
    expect(windowRoom.match?.responseWindow).toEqual({
      playerId: hostPlayerId,
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    });
    // 窗口期间不排回合计时
    expect(snapshotMessageOf(hostMessages).turnDeadline).toBeNull();
    // 出牌者没有动作；小明的合法动作里只有跳牌（没有报/抓 UNO）
    expect(windowRoom.match?.legalActions).toEqual([]);
    const guestRoom = snapshotOf(guest.receive());
    expect(
      guestRoom.match?.legalActions.every((action) => action.type === "play"),
    ).toBe(true);

    // 不到 2 秒没有任何变化
    clock.advance(JUMP_IN_WINDOW_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    // 到期：窗口关闭并结算这张数字牌（轮到下一位）
    clock.advance(1);
    const afterMessages = host.receive();
    const afterExpire = snapshotOf(afterMessages);
    expect(afterExpire.match?.phase).toBe("awaiting_play");
    expect(afterExpire.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterExpire.match?.responseWindow).toBeUndefined();
    expect(afterExpire.match?.discardTop).toEqual(playedCard);
    expect("events" in snapshotMessageOf(afterMessages)).toBe(false);
    const guestSnapshot = snapshotMessageOf(guest.receive());
    expect(guestSnapshot.serverTime).toBe(JUMP_IN_WINDOW_MS);
    expect(guestSnapshot.turnDeadline).toBe(JUMP_IN_WINDOW_MS + TURN_TIMER_MS);
    server.close();
  });

  it("真人打出 7 后选换牌对象：交换手牌，之后轮到打出者的下一位", () => {
    const room = createWindowRoom(SWAP_SEED, {
      houseRules: { stacking: false, sevenZero: true, jumpIn: false },
    });
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } = room;
    // 种子前提：房主先手，合法动作里有能出的数字 7
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const sevenAction = hostView.legalActions.find((action) => {
      if (action.type !== "play") {
        return false;
      }
      const card = hostView.hand.find((entry) => entry.id === action.cardId);
      return card !== undefined && card.kind === "number" && card.value === 7;
    });
    if (sevenAction?.type !== "play") {
      throw new Error("种子前提不成立：房主出不了数字 7");
    }
    const guestHandBefore = room.guestView.hand.map((card) => card.id);
    const hostHandBefore = hostView.hand.map((card) => card.id);

    host.send({ type: "play", cardId: sevenAction.cardId });
    const afterPlay = snapshotOf(host.receive());
    expect(afterPlay.match?.phase).toBe("awaiting_choice");
    expect(afterPlay.match?.pendingChoice).toEqual({ kind: "swap_target" });
    expect(afterPlay.match?.currentPlayerId).toBe(hostPlayerId);
    expect(afterPlay.match?.legalActions).toEqual([
      { type: "choose_swap_target", targetPlayerId: guestPlayerId },
    ]);
    guest.receive();

    host.send({ type: "choose_swap_target", targetPlayerId: guestPlayerId });
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      {
        type: "hands_swapped",
        playerId: hostPlayerId,
        targetPlayerId: guestPlayerId,
      },
    ]);
    const afterSwap = snapshotOf(hostMessages);
    // 换牌后轮到打出者的下一位（两人局就是小明）
    expect(afterSwap.match?.phase).toBe("awaiting_play");
    expect(afterSwap.match?.currentPlayerId).toBe(guestPlayerId);
    // 房主拿到的是小明的整手牌
    expect(afterSwap.match?.hand.map((card) => card.id)).toEqual(
      guestHandBefore,
    );
    // 小明拿到房主打出的 7 之外的那部分手牌
    const guestAfter = snapshotOf(guest.receive());
    expect(guestAfter.match?.hand.map((card) => card.id)).toEqual(
      hostHandBefore.filter((id) => id !== sevenAction.cardId),
    );
    server.close();
  });

  /**
   * 种子 20：跳牌开启的两真人房，双方轮流发各自视图里的第一个合法动作，
   * 会开出「有 UNO 要报」的窗口。
   * 用来验证窗口时长固定：报 UNO、抓错都不给窗口续期（规格 210 行）。
   */
  const JUMP_IN_PENDING_WINDOW_SEED = 20;
  /**
   * 种子 24：同上驱动到「有 UNO 要报」的窗口，且此刻对手手里有与顶牌完全
   * 相同的牌可跳入。供「窗口里另一人跳入」的用例使用。（旧共用种子 20 在
   * 「开局首张 +2/两人局反转作用于起始玩家」修复后局面变了，对手没有可跳
   * 的牌，换种子重扫。）
   */
  const JUMP_INTO_PENDING_WINDOW_SEED = 24;

  interface PendingWindowDrive {
    room: WindowRoom;
    /** 窗口出牌者（有 UNO 要报的人）和他的对手 */
    actorPlayerId: string;
    otherPlayerId: string;
    actor: FakeClient;
    other: FakeClient;
    /** 开窗那一刻的假时钟读数 */
    openedAt: number;
    /** 双方在开窗那一刻的视图 */
    actorView: MatchView;
    otherView: MatchView;
  }

  /**
   * 跳牌房规开启的两真人轮流发第一个合法动作驱动到响应窗口：路过没有
   * UNO 要报的跳牌窗口时照常行动（或推进时钟让窗口到期），直到开出
   * unoPending 的窗口、还没人在窗口里行动的那一刻。
   */
  function driveToPendingWindowWithJumpIn(seed: number): PendingWindowDrive {
    const room = createWindowRoom(seed, {
      houseRules: { stacking: false, sevenZero: false, jumpIn: true },
    });
    const { host, guest, hostPlayerId } = room;
    let hostView = room.hostView;
    let guestView = room.guestView;
    let guard = 0;
    while (hostView.phase !== "finished" && guard < 400) {
      guard += 1;
      if (hostView.phase === "response_window") {
        const win = hostView.responseWindow;
        if (win !== undefined && win.unoPending && !win.unoCalled) {
          const actorIsHost = win.playerId === hostPlayerId;
          return {
            room,
            actorPlayerId: win.playerId,
            otherPlayerId: actorIsHost ? room.guestPlayerId : hostPlayerId,
            actor: actorIsHost ? host : guest,
            other: actorIsHost ? guest : host,
            openedAt: room.clock.now(),
            actorView: actorIsHost ? hostView : guestView,
            otherView: actorIsHost ? guestView : hostView,
          };
        }
        const actorIsHost = hostView.currentPlayerId === hostPlayerId;
        const actorView = actorIsHost ? hostView : guestView;
        const action = actorView.legalActions[0];
        if (action !== undefined) {
          sendActionMessage(actorIsHost ? host : guest, action);
          hostView = snapshotOf(host.receive()).match ?? hostView;
          guestView = snapshotOf(guest.receive()).match ?? guestView;
          continue;
        }
        // 窗口里谁都没有动作：推进时钟让窗口到期
        room.clock.advance(2_500);
        hostView = snapshotOf(host.receive()).match ?? hostView;
        guestView = snapshotOf(guest.receive()).match ?? guestView;
        continue;
      }
      const actorIsHost = hostView.currentPlayerId === hostPlayerId;
      const actorView = actorIsHost ? hostView : guestView;
      const action = actorView.legalActions[0];
      if (action === undefined) {
        throw new Error("轮到真人但没有合法动作");
      }
      sendActionMessage(actorIsHost ? host : guest, action);
      const nextHostView = snapshotOf(host.receive()).match;
      const nextGuestView = snapshotOf(guest.receive()).match;
      if (nextHostView === undefined || nextGuestView === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      hostView = nextHostView;
      guestView = nextGuestView;
    }
    throw new Error("步数上限内没有开出响应窗口");
  }

  it("跳牌开启时出牌者在开窗后 1000ms 报 UNO：窗口保持打开，仍在开窗后 3 秒关闭", () => {
    const drive = driveToPendingWindowWithJumpIn(JUMP_IN_PENDING_WINDOW_SEED);
    const { room, actor, other, actorPlayerId, actorView, openedAt } = drive;
    const { server, clock } = room;
    // 种子前提：开出的窗口有 UNO 要报
    expect(actorView.responseWindow?.unoPending).toBe(true);
    actor.receive();
    other.receive();

    // 报 UNO：跳牌房规开启，窗口保持打开（unoCalled 变 true）
    clock.advance(1_000);
    actor.send({ type: "call_uno" });
    const actorMessages = actor.receive();
    expect(eventsOf(actorMessages)).toEqual([
      { type: "uno_called", playerId: actorPlayerId },
    ]);
    const afterCall = snapshotOf(actorMessages);
    expect(afterCall.match?.phase).toBe("response_window");
    expect(afterCall.match?.responseWindow).toEqual({
      playerId: actorPlayerId,
      unoCalled: true,
      jumpIn: true,
      unoPending: true,
    });
    // 窗口截止时间没有因为报 UNO 续期：仍是开窗那一刻加 3 秒
    expect(snapshotMessageOf(actorMessages).windowDeadline).toBe(
      openedAt + UNO_PENDING_WINDOW_MS,
    );
    other.receive();

    // 开窗后 2999ms 双方都没有新消息；再过 1ms 窗口到期结算
    clock.advance(openedAt + UNO_PENDING_WINDOW_MS - 1 - clock.now());
    expect(actor.receive()).toEqual([]);
    expect(other.receive()).toEqual([]);
    clock.advance(1);
    const expired = snapshotOf(actor.receive());
    expect(expired.match?.phase).not.toBe("response_window");
    expect(expired.match?.responseWindow).toBeUndefined();
    server.close();
  });

  it("跳牌开启时报 UNO 后另一人在 1500ms 抓错：抓错不续期，窗口仍在开窗后 3 秒关闭", () => {
    const drive = driveToPendingWindowWithJumpIn(JUMP_IN_PENDING_WINDOW_SEED);
    const { room, actor, other, actorPlayerId, otherPlayerId, openedAt } =
      drive;
    const { server, clock } = room;
    actor.receive();
    other.receive();

    // 开窗后 1000ms 报 UNO
    clock.advance(1_000);
    actor.send({ type: "call_uno" });
    expect(eventsOf(actor.receive())).toEqual([
      { type: "uno_called", playerId: actorPlayerId },
    ]);
    other.receive();

    // 开窗后 1500ms 对手抓错（出牌者已报，抓必失败）：状态不变、不续期
    clock.advance(500);
    other.send({ type: "catch_uno", targetPlayerId: actorPlayerId });
    const otherMessages = other.receive();
    expect(eventsOf(otherMessages)).toEqual([
      {
        type: "uno_catch_failed",
        byPlayerId: otherPlayerId,
        targetPlayerId: actorPlayerId,
      },
    ]);
    const afterCatch = snapshotOf(otherMessages);
    expect(afterCatch.match?.phase).toBe("response_window");
    expect(afterCatch.match?.responseWindow?.unoCalled).toBe(true);
    expect(snapshotMessageOf(otherMessages).windowDeadline).toBe(
      openedAt + UNO_PENDING_WINDOW_MS,
    );
    actor.receive();

    // 窗口仍在开窗后 3 秒关闭；出牌者已报过，没有罚摸
    clock.advance(openedAt + UNO_PENDING_WINDOW_MS - 1 - clock.now());
    expect(actor.receive()).toEqual([]);
    expect(other.receive()).toEqual([]);
    clock.advance(1);
    const expired = snapshotOf(actor.receive());
    expect(expired.match?.phase).not.toBe("response_window");
    expect(
      expired.match?.players.find((seat) => seat.playerId === actorPlayerId)
        ?.handCount,
    ).toBe(1);
    server.close();
  });

  it("跳牌开启时报 UNO 后每 2000ms 抓错一次共 5 次：窗口照常在开窗后 3 秒关闭，之后的抓错被拒", () => {
    const drive = driveToPendingWindowWithJumpIn(JUMP_IN_PENDING_WINDOW_SEED);
    const { room, actor, other, actorPlayerId, otherPlayerId } = drive;
    const { server, clock } = room;
    actor.receive();
    other.receive();

    // 开窗那一刻就报 UNO，之后每 2000ms 抓错一次
    actor.send({ type: "call_uno" });
    expect(eventsOf(actor.receive())).toEqual([
      { type: "uno_called", playerId: actorPlayerId },
    ]);
    other.receive();

    // 第一次抓错（开窗后 2000ms）：窗口还开着，抓必失败且不续期
    clock.advance(2_000);
    other.send({ type: "catch_uno", targetPlayerId: actorPlayerId });
    expect(eventsOf(other.receive())).toEqual([
      {
        type: "uno_catch_failed",
        byPlayerId: otherPlayerId,
        targetPlayerId: actorPlayerId,
      },
    ]);
    actor.receive();

    // 开窗后 3 秒窗口照常关闭并结算
    clock.advance(999);
    expect(actor.receive()).toEqual([]);
    expect(other.receive()).toEqual([]);
    clock.advance(1);
    expect(snapshotOf(actor.receive()).match?.phase).not.toBe(
      "response_window",
    );
    other.receive();

    // 窗口已关：之后每 2000ms 的抓错都收到 illegal_action，对局不再卡在窗口
    for (let i = 0; i < 4; i += 1) {
      clock.advance(2_000);
      other.send({ type: "catch_uno", targetPlayerId: actorPlayerId });
      expect(other.receive()).toEqual([
        { type: "error", code: "illegal_action", message: "现在不能这样操作" },
      ]);
      expect(actor.receive()).toEqual([]);
    }
    server.close();
  });

  it("跳牌窗口里另一人跳入：为新顶牌重新开窗，窗口记录按新窗口的类型重建（2 秒）", () => {
    const drive = driveToPendingWindowWithJumpIn(JUMP_INTO_PENDING_WINDOW_SEED);
    const { room, actor, other, otherPlayerId, otherView, openedAt } = drive;
    const { server, clock } = room;
    actor.receive();
    other.receive();

    // 对手在开窗后 500ms 跳入
    const jump = otherView.legalActions.find(
      (action) => action.type === "play",
    );
    if (jump?.type !== "play") {
      throw new Error("种子前提不成立：对手没有跳牌可出");
    }
    const jumpedCard = otherView.hand.find((card) => card.id === jump.cardId);
    if (jumpedCard === undefined) {
      throw new Error("种子前提不成立：跳入的牌不在手牌里");
    }
    clock.advance(500);
    other.send({ type: "play", cardId: jump.cardId });
    const otherMessages = other.receive();
    expect(eventsOf(otherMessages)).toEqual([
      // 跳牌落地带 jumpedIn 标记（#44）
      {
        type: "played",
        playerId: otherPlayerId,
        card: jumpedCard,
        jumpedIn: true,
      },
    ]);
    const afterJump = snapshotOf(otherMessages);
    // 窗口为跳入者重新打开：出牌者换人、没有 UNO 要报
    expect(afterJump.match?.phase).toBe("response_window");
    expect(afterJump.match?.responseWindow).toEqual({
      playerId: otherPlayerId,
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    });
    expect(afterJump.match?.discardTop).toEqual(jumpedCard);
    // 窗口记录按跳入那一刻重建：新窗口是 2 秒的跳牌窗口
    expect(snapshotMessageOf(otherMessages).windowDeadline).toBe(
      openedAt + 500 + JUMP_IN_WINDOW_MS,
    );
    actor.receive();

    // 新窗口在跳入后 2 秒到期结算（旧的 3 秒定时器已作废）
    clock.advance(openedAt + 500 + JUMP_IN_WINDOW_MS - 1 - clock.now());
    expect(actor.receive()).toEqual([]);
    expect(other.receive()).toEqual([]);
    clock.advance(1);
    expect(snapshotOf(other.receive()).match?.phase).not.toBe(
      "response_window",
    );
    server.close();
  });
});

describe("回合计时", () => {
  /**
   * 种子 1：两真人房开局轮到房主等待出牌；期限到点（或主动）摸牌时
   * 摸到的是能出的牌（进入等待出摸到的牌）。
   *（旧种子 6 在「开局首张 +2/两人局反转作用于起始玩家」修复后先手变了，
   * 换种子重扫。）
   */
  const TURN_SEED = 1;
  /** 种子 14：两真人房开局轮到房主等待出牌，且第一个合法动作是出牌 */
  const PLAY_FIRST_SEED = 14;
  /** 种子 25：单人房开局首张是万能牌，轮到房主选颜色 */
  const SOLO_OPENING_WILD_SEED = 25;
  /** 种子 2：三人房（房主 + 小明 + AI）AI 先手 */
  const AI_FIRST_SEED = 2;
  /** 期限时长：30 秒，见 rooms.ts 的 TURN_TIMER_MS */
  const TURN_TIMER_MS = 30_000;
  /** 自动行动延迟：1.5 秒，见 rooms.ts 的 AUTO_ACTION_DELAY_MS */
  const AUTO_ACTION_DELAY_MS = 1500;
  // 心跳超时放大到 24 小时：推进时钟时不被默认 30 秒心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

  it("两名真人同房：轮到的真人收到的快照里 turnDeadline 等于 serverTime 加 30 秒", () => {
    const {
      server,
      clock,
      host,
      guest,
      hostPlayerId,
      hostView,
      openingHostMessages,
    } = createHumanMatchRoom(TURN_SEED, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    expect(hostView.phase).toBe("awaiting_play");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);

    const opening = snapshotMessageOf(openingHostMessages);
    if (opening.serverTime === undefined) {
      throw new Error("开局快照没有 serverTime");
    }
    expect(opening.serverTime).toBe(0);
    expect(opening.turnDeadline).toBe(opening.serverTime + TURN_TIMER_MS);
    // 期限前没有任何动作
    clock.advance(TURN_TIMER_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    server.close();
  });

  it("30 秒没行动：服务器代为摸一张并轮到下一位，摸到能出的牌也不出", () => {
    const { server, clock, host, guest, hostPlayerId, guestPlayerId } =
      createHumanMatchRoom(TURN_SEED, {
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      });

    clock.advance(TURN_TIMER_MS);
    const hostMessages = host.receive();
    // 代为摸一张：事件只有一条 drew
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    const finalRoom = snapshotOf([hostMessages.at(-1) as ServerMessage]);
    // 摸到能出的牌也不出：紧接着代为放弃，回合已交给小明
    expect(finalRoom.match?.phase).toBe("awaiting_play");
    expect(finalRoom.match?.currentPlayerId).toBe(guestPlayerId);
    const guestMessages = guest.receive();
    expect(eventsOf(guestMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    expect(
      snapshotOf([guestMessages.at(-1) as ServerMessage]).match
        ?.currentPlayerId,
    ).toBe(guestPlayerId);
    // 小明接棒：期限从交接时刻重新开始
    const guestSnapshot = snapshotMessageOf(guestMessages);
    if (guestSnapshot.serverTime === undefined) {
      throw new Error("快照没有 serverTime");
    }
    expect(guestSnapshot.turnDeadline).toBe(
      guestSnapshot.serverTime + TURN_TIMER_MS,
    );
    server.close();
  });

  it("期限到点代为摸牌的中间快照不再计时（期限已用于这次代作）", () => {
    const { server, clock, host } = createHumanMatchRoom(TURN_SEED, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    host.receive();
    clock.advance(TURN_TIMER_MS);
    // 第一次代作（摸牌）随后的快照：本回合期限已耗尽，turnDeadline 为 null
    const hostMessages = host.receive();
    expect(hostMessages).toHaveLength(2);
    const afterDraw = snapshotMessageOf([hostMessages[0] as ServerMessage]);
    expect(afterDraw.turnDeadline).toBeNull();
    // 紧接着的放弃出牌后，期限属于下一位玩家
    const afterKeep = snapshotMessageOf([hostMessages[1] as ServerMessage]);
    if (afterKeep.serverTime === undefined) {
      throw new Error("快照没有 serverTime");
    }
    expect(afterKeep.turnDeadline).toBe(afterKeep.serverTime + TURN_TIMER_MS);
    server.close();
  });

  it("等待出摸到的牌阶段期限到点：放弃出牌，手牌保留", () => {
    const {
      server,
      clock,
      host,
      guest,
      hostPlayerId,
      guestPlayerId,
      hostView,
    } = createHumanMatchRoom(TURN_SEED, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    host.receive();
    guest.receive();
    // 期限内主动摸一张：摸到的能出，进入等待出摸到的牌
    host.send({ type: "draw" });
    const drawnMessages = host.receive();
    expect(snapshotOf(drawnMessages).match?.phase).toBe("awaiting_play_drawn");
    expect(snapshotOf(drawnMessages).match?.drawnCard).toBeDefined();
    guest.receive();

    clock.advance(TURN_TIMER_MS);
    const hostMessages = host.receive();
    // 放弃出摸到的牌没有事件
    expect("events" in snapshotMessageOf(hostMessages)).toBe(false);
    const room = snapshotOf(hostMessages);
    expect(room.match?.phase).toBe("awaiting_play");
    expect(room.match?.currentPlayerId).toBe(guestPlayerId);
    expect(room.match?.drawnCard).toBeUndefined();
    expect(
      room.match?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(hostView.hand.length + 1);
    server.close();
  });

  it("一个回合一个期限：等待出牌耗 20 秒后摸牌，再过 10 秒就放弃出牌", () => {
    const { server, clock, host, guest, guestPlayerId } = createHumanMatchRoom(
      TURN_SEED,
      { heartbeatTimeoutMs: HEARTBEAT_NEVER_MS },
    );
    host.receive();
    guest.receive();

    // 等待出牌阶段耗掉 20 秒后摸牌：期限没有重置，仍是开局排下的那一份
    clock.advance(20_000);
    host.send({ type: "draw" });
    const drawnSnapshot = snapshotMessageOf(host.receive());
    expect(drawnSnapshot.serverTime).toBe(20_000);
    expect(drawnSnapshot.turnDeadline).toBe(TURN_TIMER_MS);
    guest.receive();

    // 再过 10 秒（而不是重新计的 30 秒）就到点：代为放弃出摸到的牌
    clock.advance(TURN_TIMER_MS - 20_000 - 1);
    expect(host.receive()).toEqual([]);
    clock.advance(1);
    const hostMessages = host.receive();
    expect("events" in snapshotMessageOf(hostMessages)).toBe(false);
    const room = snapshotOf(hostMessages);
    expect(room.match?.phase).toBe("awaiting_play");
    expect(room.match?.currentPlayerId).toBe(guestPlayerId);
    server.close();
  });

  it("单机不计时：turnDeadline 为 null，真人挂很久也不会被代为行动", () => {
    const room = createSoloMatchRoom(SOLO_OPENING_WILD_SEED, 1, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const { server, clock, host, hostPlayerId, hostView, openingMessage } =
      room;
    expect(hostView.phase).toBe("awaiting_choice");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    expect(openingMessage.turnDeadline).toBeNull();
    expect(openingMessage.serverTime).toBe(0);

    clock.advance(TURN_TIMER_MS * 3);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("轮到 AI 时不排期限：快照 turnDeadline 为 null，轮到真人时重新开始 30 秒", () => {
    const { server, clock, host, aiPlayerId, hostView, openingHostMessages } =
      createMatchRoom(AI_FIRST_SEED, {
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      });
    expect(hostView.currentPlayerId).toBe(aiPlayerId);
    // 先手是 AI：开局快照不排期限
    expect(snapshotMessageOf(openingHostMessages).turnDeadline).toBeNull();

    // AI 每次行动后仍轮到自己时（例如出万能牌后选色），期限始终为 null；
    // 轮到在线真人后，期限从那一刻重新开始 30 秒
    let latest: RoomSnapshotMessage | undefined;
    for (let i = 0; i < 10; i += 1) {
      clock.advance(AUTO_ACTION_DELAY_MS);
      const messages = host.receive();
      if (messages.length === 0) {
        break;
      }
      latest = snapshotMessageOf(messages);
      if (snapshotOf([latest]).match?.currentPlayerId !== aiPlayerId) {
        break;
      }
    }
    if (latest === undefined) {
      throw new Error("AI 行动后没有收到快照");
    }
    expect(snapshotOf([latest]).match?.currentPlayerId).not.toBe(aiPlayerId);
    if (latest.serverTime === undefined) {
      throw new Error("快照没有 serverTime");
    }
    expect(latest.serverTime).toBe(clock.now());
    expect(latest.turnDeadline).toBe(latest.serverTime + TURN_TIMER_MS);
    server.close();
  });

  it("真人行动后轮到另一名真人：期限从行动时刻重新开始", () => {
    const {
      server,
      clock,
      host,
      guest,
      hostPlayerId,
      guestPlayerId,
      hostView,
    } = createHumanMatchRoom(PLAY_FIRST_SEED, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    host.receive();
    guest.receive();

    // 房主在期限里等了 10 秒才行动：小明的期限从行动时刻重新算 30 秒
    clock.advance(10_000);
    const play = hostView.legalActions[0];
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主的第一个合法动作不是出牌");
    }
    host.send({ type: "play", cardId: play.cardId });
    const guestSnapshot = snapshotMessageOf(guest.receive());
    expect(snapshotOf([guestSnapshot]).match?.currentPlayerId).toBe(
      guestPlayerId,
    );
    expect(guestSnapshot.serverTime).toBe(10_000);
    expect(guestSnapshot.turnDeadline).toBe(40_000);
    server.close();
  });

  /**
   * 种子 120：两真人房开局轮到房主，他的第一个合法动作是出跳过牌。
   * 跳过（两人局的反转同理）后仍轮到自己：进入等待出牌就是新回合，
   * 期限从出牌那一刻重新起算，而不是沿用开局排下的那一份。
   */
  const SKIP_SELF_SEED = 120;

  it("跳过后仍轮到自己：新回合的期限从出牌时刻重新起算，旧期限到点不再代摸", () => {
    const {
      server,
      clock,
      host,
      guest,
      hostPlayerId,
      guestPlayerId,
      hostView,
    } = createHumanMatchRoom(SKIP_SELF_SEED, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    // 种子前提：开局轮到房主等待出牌，第一个合法动作是出跳过牌
    expect(hostView.phase).toBe("awaiting_play");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const play = hostView.legalActions[0];
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主的第一个合法动作不是出牌");
    }
    const playedCard = hostView.hand.find((card) => card.id === play.cardId);
    if (
      playedCard === undefined ||
      (playedCard.kind !== "skip" && playedCard.kind !== "reverse")
    ) {
      throw new Error("种子前提不成立：打出的不是跳过/反转牌");
    }
    host.receive();
    guest.receive();

    // 开局后 20 秒出跳过：仍轮到房主，期限从出牌时刻重新起算（t+50000）
    clock.advance(20_000);
    host.send({ type: "play", cardId: play.cardId });
    const hostMessages = host.receive();
    const afterPlay = snapshotOf(hostMessages);
    expect(afterPlay.match?.phase).toBe("awaiting_play");
    expect(afterPlay.match?.currentPlayerId).toBe(hostPlayerId);
    expect(snapshotMessageOf(hostMessages).serverTime).toBe(20_000);
    expect(snapshotMessageOf(hostMessages).turnDeadline).toBe(50_000);
    guest.receive();

    // 旧期限（开局 + 30 秒 = t+30000）已经作废：推进到那里没有任何代摸
    clock.advance(10_000);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    // 新期限 t+50000 到点：代为摸一张并放弃，回合交给小明
    clock.advance(19_999);
    expect(host.receive()).toEqual([]);
    clock.advance(1);
    const hostTimeoutMessages = host.receive();
    expect(eventsOf(hostTimeoutMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    expect(snapshotOf(hostTimeoutMessages).match?.currentPlayerId).toBe(
      guestPlayerId,
    );
    server.close();
  });

  it("时长可注入：注入 5 秒时 5 秒到点代为摸牌并轮到下一位", () => {
    const { server, clock, host, guest, hostPlayerId, guestPlayerId } =
      createHumanMatchRoom(TURN_SEED, {
        turnTimerMs: 5_000,
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      });
    host.receive();
    guest.receive();
    clock.advance(4_999);
    expect(host.receive()).toEqual([]);
    clock.advance(1);
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      { type: "drew", playerId: hostPlayerId, count: 1 },
    ]);
    expect(
      snapshotOf([hostMessages.at(-1) as ServerMessage]).match?.currentPlayerId,
    ).toBe(guestPlayerId);
    server.close();
  });

  it("每条快照都带 serverTime：大厅和对局中的快照都是服务器的当前时间", () => {
    const clock = createFakeClock(1_234);
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(1),
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const joined = host.receive();
    expect(snapshotMessageOf(joined).serverTime).toBe(1_234);
    // 大厅里不计时：turnDeadline 为 null
    expect(snapshotMessageOf(joined).turnDeadline).toBeNull();
    const roomCode = snapshotOf(joined).roomCode;

    clock.advance(5_000);
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const guestJoined = guest.receive();
    expect(snapshotMessageOf(guestJoined).serverTime).toBe(6_234);
    expect(snapshotMessageOf(host.receive()).serverTime).toBe(6_234);
    server.close();
  });
});

describe("自动行动", () => {
  /** 种子 2：AI 先手 */
  const AI_FIRST_SEED = 2;
  /** 种子 1：房主先手且有牌可出 */
  const HOST_FIRST_SEED = 1;
  /** 种子 145：房主加两个 AI，AI 先手，房主每次挑第一个合法动作时能打完整局 */
  const TWO_AI_SEED = 145;
  /** 种子 97：单人房开局首张是万能牌，轮到 AI 选颜色 */
  const AI_CHOICE_SEED = 97;
  /** 自动行动延迟：1.5 秒，见 rooms.ts 的 AUTO_ACTION_DELAY_MS */
  const AUTO_ACTION_DELAY_MS = 1500;

  it("轮到 AI：不到 1.5 秒没有任何变化，到 1.5 秒 AI 行动且真人收到新快照和事件", () => {
    const { server, clock, host, guest, aiPlayerId, hostView, guestView } =
      createMatchRoom(AI_FIRST_SEED);
    // 种子前提：先手是 AI
    expect(hostView.currentPlayerId).toBe(aiPlayerId);

    clock.advance(AUTO_ACTION_DELAY_MS - 1);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    clock.advance(1);
    const hostMessages = host.receive();
    const hostRoom = snapshotOf(hostMessages);
    const events = eventsOf(hostMessages);
    const firstEvent = events?.[0];
    if (firstEvent === undefined || !("playerId" in firstEvent)) {
      throw new Error("AI 行动没有产生带玩家的事件");
    }
    expect(firstEvent.playerId).toBe(aiPlayerId);
    // AI 行动使对局前进：视图不再等于开局视图（AI 出万能牌时仍轮到他自己选颜色，不换人）
    expect(hostRoom.match).toBeDefined();
    expect(hostRoom.match).not.toEqual(hostView);
    const guestMessages = guest.receive();
    expect(eventsOf(guestMessages)).toEqual(events);
    expect(snapshotOf(guestMessages).match).not.toEqual(guestView);
    server.close();
  });

  it("轮到在线真人时不排定时器：推进 1.5 秒没有任何变化", () => {
    const { server, clock, host, guest, hostPlayerId, hostView } =
      createMatchRoom(HOST_FIRST_SEED);
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    clock.advance(AUTO_ACTION_DELAY_MS);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    server.close();
  });

  it("AI 轮到选颜色：按 AI 的规则选手里最多的颜色，不随机", () => {
    // 心跳超时放大：对局推进不被默认 30 秒心跳超时打断
    const room = createSoloMatchRoom(AI_CHOICE_SEED, 1, {
      heartbeatTimeoutMs: 24 * 60 * 60 * 1000,
    });
    const { server, clock, host, aiPlayerIds, hostView } = room;
    // 种子前提：开局首张是万能牌，轮到 AI 选颜色
    expect(hostView.phase).toBe("awaiting_choice");
    expect(aiPlayerIds).toContain(hostView.currentPlayerId);
    const aiPlayerId = aiPlayerIds[0] ?? "";

    clock.advance(AUTO_ACTION_DELAY_MS);
    const hostMessages = host.receive();
    // 一次性检查（种子 97）：AI 手牌是
    // green-reverse-2、blue-6、red-5、wild-4、red-8、red-1、wild-3，
    // 红色 3 张最多，pickAutoColor 取红（平局按红黄绿蓝、无色牌取红的规则）
    expect(eventsOf(hostMessages)).toEqual([
      { type: "color_chosen", playerId: aiPlayerId, color: "red" },
    ]);
    server.close();
  });

  it("连续多个 AI：每次状态变化恰好一次行动，直到有人出完手牌；结束后推进时钟不再有任何消息", () => {
    const { server, clock, host, hostPlayerId, aiPlayerIds, hostView } =
      createSoloMatchRoom(TWO_AI_SEED, 2);
    // 种子前提：先手是 AI
    expect(aiPlayerIds).toContain(hostView.currentPlayerId);

    let latestView = hostView;
    const allEvents: MatchEvent[] = [];
    let finished = false;
    let guard = 0;
    while (guard < 400) {
      guard += 1;
      let messages: ServerMessage[];
      if (latestView.currentPlayerId === hostPlayerId) {
        // 房主是真人：用快照下发的第一个合法动作出牌
        const action = latestView.legalActions[0];
        if (action === undefined) {
          throw new Error("种子前提不成立：轮到房主但没有合法动作");
        }
        sendActionMessage(host, action);
        messages = host.receive();
      } else {
        clock.advance(AUTO_ACTION_DELAY_MS);
        messages = host.receive();
      }
      // 每次推进恰好一次行动：一次行动至多产生一份「动作事件」（played、drew、
      // color_chosen、challenged、uno_called 等）。已知的两处多一份各有出处：
      // AI 打出倒数第二张时报 UNO（延迟 0）跟打出同一批送达（多一份 uno_called）；
      // 质疑结算里 challenged 和随之的摸牌同属一次行动（多一份标记）。
      // 残留定时器导致的一次推进两次行动会多出无出处的动作事件，在这里暴露
      const actionEvents = messages.flatMap((message) =>
        message.type === "room_snapshot" ? (message.events ?? []) : [],
      );
      const countOfType = (type: MatchEvent["type"]): number =>
        actionEvents.filter((event) => event.type === type).length;
      const actionMarkers =
        countOfType("played") +
        countOfType("drew") +
        countOfType("no_draw") +
        countOfType("color_chosen") +
        countOfType("challenged") +
        countOfType("uno_called") +
        countOfType("uno_caught") +
        countOfType("uno_catch_failed") +
        countOfType("hands_swapped") +
        countOfType("hands_rotated");
      const expectedActions =
        1 + countOfType("uno_called") + countOfType("challenged");
      expect(actionMarkers).toBe(expectedActions);
      // 且没有错误消息（残留定时器的重复动作会被规则引擎拒绝）
      expect(messages.filter((message) => message.type === "error")).toEqual(
        [],
      );
      const room = snapshotOf(messages);
      allEvents.push(...(eventsOf(messages) ?? []));
      const nextView = room.match;
      if (nextView === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      latestView = nextView;
      if (nextView.phase === "finished") {
        finished = true;
        break;
      }
    }
    expect(finished).toBe(true);
    // 结束事件带获胜者和名次
    expect(allEvents.at(-1)?.type).toBe("finished");
    // 对局结束后不再排定时器：大幅推进时钟没有任何新消息
    clock.advance(60_000);
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("对局中断线的真人由自动行动接管，其他人的快照里他仍是断线", () => {
    const { server, clock, host, guest, hostPlayerId, hostView } =
      createMatchRoom(HOST_FIRST_SEED);
    // 种子前提：先手是房主
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const handCountBefore =
      hostView.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount ?? 0;

    host.close();
    const afterClose = snapshotOf(guest.receive());
    expect(afterClose.state).toBe("match");
    const hostSeat = afterClose.seats.find(
      (seat) => seat.playerId === hostPlayerId,
    );
    expect(hostSeat?.connected).toBe(false);
    expect(afterClose.seats).toHaveLength(3);

    clock.advance(AUTO_ACTION_DELAY_MS);
    const guestMessages = guest.receive();
    const room = snapshotOf(guestMessages);
    const events = eventsOf(guestMessages);
    const firstEvent = events?.[0];
    if (firstEvent === undefined || !("playerId" in firstEvent)) {
      throw new Error("托管行动没有产生带玩家的事件");
    }
    expect(firstEvent.playerId).toBe(hostPlayerId);
    expect(room.match?.currentPlayerId).not.toBe(hostPlayerId);
    const handCountAfter = room.match?.players.find(
      (seat) => seat.playerId === hostPlayerId,
    )?.handCount;
    // 断线者确实动过手：打出一张（少一张）或摸进一张（多一张）
    expect([handCountBefore - 1, handCountBefore + 1]).toContain(
      handCountAfter,
    );
    // 座位还在，仍标记为断线
    const seatAfter = room.seats.find((seat) => seat.playerId === hostPlayerId);
    expect(seatAfter?.connected).toBe(false);
    server.close();
  });

  it("全员断线的对局不再由自动行动续命：最后一次真人操作满 2 小时过期删除，即使对局仍在自动进行", () => {
    const clock = createFakeClock();
    // 自动行动延迟 1 小时：第一次自动行动落在 2 小时空闲过期之前，但它不是
    // 真人操作，不重排空闲定时器（空闲只由真人操作重排）
    const server = createTestServer({
      clock,
      // 种子 48：房主断线后纯自动行动能打完一局（一次性枚举；
      // 旧种子 5 在质疑规则下打得太久，超出循环上限）
      random: createFakeRandomSource(48),
      heartbeatTimeoutMs: 24 * 60 * 60 * 1000,
      autoActionDelayMs: 60 * 60 * 1000,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "start_match" });
    host.receive();
    host.close();

    const stranger = server.connect();
    /** 路人凭码加入探测房间是否存在：对局/结算 → room_in_match，删除后 → room_not_found */
    const probe = (): string => {
      stranger.send({ type: "join_room", roomCode, nickname: "路人" });
      const messages = stranger.receive();
      const first = messages[0];
      if (first?.type !== "error") {
        throw new Error("探测没有收到错误");
      }
      return first.code;
    };

    // 房主断线后整局只剩服务器推进（AI 行动和托管自动行动）：1.5 小时时
    // 第一次自动行动已经发生过，房间仍在对局中——过期时刻还剩半小时
    clock.advance(90 * 60 * 1000);
    expect(probe()).toBe("room_in_match");

    // 满 2 小时（自最后一次真人操作「开始对局」起算）过期删除，
    // 此刻对局可能还没自动打完：服务器推进不给房间续命
    clock.advance(30 * 60 * 1000);
    expect(probe()).toBe("room_not_found");
    server.close();
  });
});

describe("对局中的离开与房间删除", () => {
  /** 种子 1：房主先手且有牌可出 */
  const HOST_FIRST_SEED = 1;
  /** 种子 30：三名玩家（两真人加 AI）用「真人挑第一个合法动作」能打完整局 */
  const WHOLE_MATCH_SEED = 30;
  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  // 心跳超时放大到 24 小时：空闲过期只由房间空闲驱动，不被心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

  function createServerWithClock(seed: number): {
    clock: FakeClock;
    server: TestServer;
  } {
    const clock = createFakeClock();
    return {
      clock,
      server: createTestServer({
        clock,
        random: createFakeRandomSource(seed),
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      }),
    };
  }

  /** 建房、加入、加 AI、开局，返回双方和座位 id（含 AI） */
  function startThreeSeatMatch(test: { server: TestServer }): {
    host: FakeClient;
    guest: FakeClient;
    ids: string[];
    hostView: MatchView;
    guestView: MatchView;
  } {
    const host = test.server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = test.server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({ type: "add_ai" });
    const aiPlayerId = snapshotOf(host.receive()).seats[2]?.playerId ?? "";
    guest.receive();
    host.send({ type: "start_match" });
    const hostOpening = host.receive();
    const guestOpening = guest.receive();
    const ids = [
      snapshotOf(hostOpening).you.playerId,
      snapshotOf(guestOpening).you.playerId,
      aiPlayerId,
    ];
    const hostView = snapshotOf(hostOpening).match;
    const guestView = snapshotOf(guestOpening).match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    return { host, guest, ids, hostView, guestView };
  }

  it("对局中 leave_room 等同断线：座位保留、标为断线，随后由自动行动接管", () => {
    const test = createServerWithClock(HOST_FIRST_SEED);
    const { host, guest, ids } = startThreeSeatMatch(test);
    const hostPlayerId = ids[0] ?? "";

    host.send({ type: "leave_room" });
    // 主动离开对局不收到任何消息，连接也还开着
    expect(host.receive()).toEqual([]);
    expect(host.isOpen).toBe(true);
    const guestRoom = snapshotOf(guest.receive());
    expect(guestRoom.state).toBe("match");
    expect(guestRoom.seats).toHaveLength(3);
    expect(guestRoom.seats.map((seat) => seat.nickname)).toEqual([
      "房主",
      "小明",
      "AI1",
    ]);
    expect(
      guestRoom.seats.find((seat) => seat.playerId === hostPlayerId)?.connected,
    ).toBe(false);

    // 轮到房主的座位时由自动行动接管
    test.clock.advance(1500);
    const guestMessages = guest.receive();
    const firstEvent = eventsOf(guestMessages)?.[0];
    if (firstEvent === undefined || !("playerId" in firstEvent)) {
      throw new Error("托管行动没有产生带玩家的事件");
    }
    expect(firstEvent.playerId).toBe(hostPlayerId);
    expect(snapshotOf(guestMessages).state).toBe("match");
    test.server.close();
  });

  it("房间删除后推进时钟不会出错也没有消息发出：没有残留的定时器", () => {
    const test = createServerWithClock(WHOLE_MATCH_SEED);
    const { host, guest, ids, hostView, guestView } = startThreeSeatMatch(test);
    const clients = new Map<string, FakeClient>([
      [ids[0] ?? "", host],
      [ids[1] ?? "", guest],
    ]);
    // 各真人自己的最新视图：legalActions 按收件人过滤，不能混用
    const clientViews = new Map<string, MatchView>([
      [ids[0] ?? "", hostView],
      [ids[1] ?? "", guestView],
    ]);

    // 先把对局打到结算：真人各发自己视图里的第一个合法动作，轮到 AI 推进
    //（对局自己不会结束——只摸不出的回合循环打不完，这里主动打完以进入结算；
    // 真人的动作同时重排空闲计时）
    let finished = false;
    let guard = 0;
    const hostId = ids[0] ?? "";
    const guestId = ids[1] ?? "";
    while (!finished && guard < 400) {
      guard += 1;
      const current = clientViews.get(hostId)?.currentPlayerId;
      const client =
        current === hostId ? host : current === guestId ? guest : undefined;
      if (current === undefined || client === undefined) {
        // 轮到 AI（或视图还没就绪）：推进自动行动
        test.clock.advance(1500);
      } else {
        const action = clientViews.get(current)?.legalActions[0];
        if (action === undefined) {
          throw new Error("轮到真人但没有合法动作");
        }
        sendActionMessage(client, action);
      }
      for (const [playerId, client] of clients) {
        const messages = client.receive();
        if (messages.length === 0) {
          continue;
        }
        const view = snapshotOf([messages.at(-1) as ServerMessage]).match;
        if (view !== undefined) {
          clientViews.set(playerId, view);
        }
      }
      finished =
        clientViews.get(ids[0] ?? "")?.phase === "finished" ||
        clientViews.get(ids[1] ?? "")?.phase === "finished";
    }
    expect(finished).toBe(true);

    // 结算里没有任何定时器：房间空闲 2 小时过期删除，留守的两位真人都收到提示
    test.clock.advance(TWO_HOURS_MS);
    const expired = [
      {
        type: "error",
        code: "room_expired",
        message: "房间因长时间空闲已关闭",
      },
    ];
    expect(host.receive()).toEqual(expired);
    expect(guest.receive()).toEqual(expired);

    // 删除后再推进时钟：没有残留定时器触发，也不出错
    test.clock.advance(TWO_HOURS_MS);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);
    expect(host.isOpen).toBe(true);
    expect(guest.isOpen).toBe(true);

    // 两人都已解绑：发对局动作按「不在房间里」拒绝
    host.send({ type: "draw" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "现在不能这样操作",
      },
    ]);
    test.server.close();
  });
});

// 心跳超时放大到 24 小时：整局由假时钟推进，不被心跳超时打断
const WHOLE_MATCH_HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

interface WholeMatchDrive {
  server: TestServer;
  clock: FakeClock;
  host: FakeClient;
  guest: FakeClient;
  roomCode: string;
  winnerId: string;
  /** 每位真人的完整收件记录（JSON 行） */
  logs: string[][];
  /** 每位真人的视图部分（room 对象）里出现过的牌 id */
  viewIds: Set<string>[];
  /** 事件里公开过的牌：所有 played 的牌加开局弃牌堆顶 */
  publicIds: Set<string>;
  /** 每位真人按收到顺序排的事件 JSON 序列 */
  eventLines: string[][];
  /** 每位真人收到的最后一份快照；整局打完后就是结算快照 */
  finalRooms: (RoomSnapshot | undefined)[];
  /** 每位真人最后一份带事件的快照所附带的事件；整局打完后是结束那一批 */
  lastEvents: (MatchEvent[] | undefined)[];
}

/**
 * 从开始对局一路驱动到「已结束」：真人发各自视图里 legalActions 的第一个动作，
 * AI 靠推进时钟；沿途对每条收到的消息做过滤检查。
 */
function driveWholeMatch(seed: number): WholeMatchDrive {
  const room = createMatchRoom(seed, {
    heartbeatTimeoutMs: WHOLE_MATCH_HEARTBEAT_NEVER_MS,
  });
  const { server, clock, host, guest, roomCode, hostPlayerId, guestPlayerId } =
    room;
  const clients = [host, guest];
  const logs: string[][] = [[], []];
  const viewIds: Set<string>[] = [new Set(), new Set()];
  const publicIds = new Set<string>();
  const eventLines: string[][] = [[], []];
  const finalRooms: (RoomSnapshot | undefined)[] = [undefined, undefined];
  const lastEvents: (MatchEvent[] | undefined)[] = [undefined, undefined];
  const views: (MatchView | undefined)[] = [room.hostView, room.guestView];
  let winnerId = "";
  let initialTopSeen = false;
  // 开局快照人人一份：弃牌堆顶和最近打出的牌（含被盖掉的开局首张）都是公开信息
  for (const openingView of views) {
    publicIds.add(openingView?.discardTop.id ?? "");
    for (const card of openingView?.recentDiscards ?? []) {
      publicIds.add(card.id);
    }
  }

  /** 收走全部挂着的消息，记录并逐条检查；返回各自最新一份对局视图 */
  const record = (): (MatchView | undefined)[] => {
    const latest: (MatchView | undefined)[] = [undefined, undefined];
    for (const [index, client] of clients.entries()) {
      for (const message of client.receive()) {
        logs[index].push(JSON.stringify(message));
        if (message.type !== "room_snapshot") {
          continue;
        }
        finalRooms[index] = message.room;
        if (message.events !== undefined) {
          lastEvents[index] = message.events;
        }
        const match = message.room.match;
        if (match === undefined) {
          continue;
        }
        // 视图部分只允许出现自己的手牌、刚摸到的牌、弃牌堆顶和最近打出的牌
        const allowed = new Set([
          ...match.hand.map((card) => card.id),
          match.discardTop.id,
          ...(match.recentDiscards ?? []).map((card) => card.id),
          ...(match.drawnCard !== undefined ? [match.drawnCard.id] : []),
        ]);
        const roomIds = cardIdsInText(JSON.stringify(message.room));
        for (const id of roomIds) {
          expect(allowed.has(id)).toBe(true);
        }
        for (const id of roomIds) {
          viewIds[index].add(id);
        }
        if (!initialTopSeen) {
          // 开局弃牌堆顶是公开信息（尚未有开局事件可下发的阶段）
          publicIds.add(match.discardTop.id);
          initialTopSeen = true;
        }
        // 事件只带公开信息：drew 只有张数，别人摸到的牌和摸牌堆永不出现
        for (const event of message.events ?? []) {
          if (event.type === "played") {
            expect(Object.keys(event).sort()).toEqual([
              "card",
              "playerId",
              "type",
            ]);
            publicIds.add(event.card.id);
          } else if (event.type === "drew") {
            expect(Object.keys(event).sort()).toEqual([
              "count",
              "playerId",
              "type",
            ]);
            expect("card" in event).toBe(false);
          } else if (event.type === "no_draw") {
            expect(Object.keys(event).sort()).toEqual(["playerId", "type"]);
          } else if (event.type === "finished") {
            expect(Object.keys(event).sort()).toEqual([
              "rankings",
              "type",
              "winnerId",
            ]);
            winnerId = event.winnerId;
          } else {
            // 其它公开事件（跳过、反转、开局、选颜色等）：不得携带任何牌的内容
            expect("card" in event).toBe(false);
            expect("cards" in event).toBe(false);
            expect("hand" in event).toBe(false);
          }
          eventLines[index].push(JSON.stringify(event));
        }
        latest[index] = match;
      }
    }
    return latest;
  };

  record();
  let guard = 0;
  while (views[0]?.phase !== "finished" && guard < 400) {
    guard += 1;
    const view = views[0];
    if (view === undefined) {
      throw new Error("房主的对局视图丢失");
    }
    const current = view.currentPlayerId;
    const sendFirstAction = (index: number): void => {
      const action = views[index]?.legalActions[0];
      if (action === undefined) {
        throw new Error("轮到真人但没有合法动作");
      }
      const client = clients[index];
      if (client === undefined) {
        throw new Error("真人客户端丢失");
      }
      sendActionMessage(client, action);
    };
    if (current === hostPlayerId) {
      sendFirstAction(0);
    } else if (current === guestPlayerId) {
      sendFirstAction(1);
    } else {
      clock.advance(1500);
    }
    const latest = record();
    for (const index of [0, 1]) {
      views[index] = latest[index] ?? views[index];
    }
  }
  if (views[0]?.phase !== "finished") {
    throw new Error("对局没有在步数上限内走到已结束");
  }
  if (winnerId === "") {
    throw new Error("整局打完却没有收到结束事件");
  }
  return {
    server,
    clock,
    host,
    guest,
    roomCode,
    winnerId,
    logs,
    viewIds,
    publicIds,
    eventLines,
    finalRooms,
    lastEvents,
  };
}

describe("整局与过滤不变量", () => {
  /**
   * 三人局（两名真人加一个 AI）能打完的种子是一次性枚举出来的：
   * 真人永远挑服务器下发的 legalActions 里的第一个动作（含等待选择的第一个颜色、
   * 等待摸牌回应的接受摸牌）、AI 由注入随机源随机挑合法动作时，万能牌与 +4
   * 规则下前 120 个种子里能走到已结束的（旧种子 9、24 在新规则下打不完）。
   */
  const WHOLE_MATCH_SEEDS = [20, 30];

  it.each(WHOLE_MATCH_SEEDS)(
    "整局（种子 %i）：两名真人加一个 AI 打到已结束，全程过滤不泄露",
    (seed) => {
      const drive = driveWholeMatch(seed);
      // 两位真人在场全程连通：看到的公共事件序列应完全一致
      expect(drive.eventLines[0]).toEqual(drive.eventLines[1]);
      // 独立判据：各人视图里出现过的私有牌（不在公开集合里）绝不出现在别人的消息里
      for (const [index, ids] of drive.viewIds.entries()) {
        const privates = [...ids].filter((id) => !drive.publicIds.has(id));
        for (let other = 0; other < drive.logs.length; other += 1) {
          if (other === index) {
            continue;
          }
          const otherLog = drive.logs[other].join("\n");
          for (const id of privates) {
            expect(otherLog).not.toContain(`"id":"${id}"`);
          }
        }
      }
      // 获胜者已出完手牌
      expect(drive.winnerId).not.toBe("");
      // 对局结束后不再排定时器：大幅推进时钟没有任何新消息
      drive.clock.advance(60_000);
      expect(drive.host.receive()).toEqual([]);
      expect(drive.guest.receive()).toEqual([]);
      drive.server.close();
    },
  );
});

describe("结算与再来一局", () => {
  it.each([9, 24])(
    "整局（种子 %i）结束：房间切到结算，快照带结算数据且不含手牌内容，结束广播附带 finished 事件",
    (seed) => {
      const drive = driveWholeMatch(seed);
      for (const room of drive.finalRooms) {
        expect(room?.state).toBe("result");
        const result = room?.match?.result;
        if (result === undefined) {
          throw new Error("结算快照没有结算数据");
        }
        // 结算数据只有获胜者和名次两个字段，不含任何手牌内容
        expect(Object.keys(result).sort()).toEqual(["rankings", "winnerId"]);
        expect(result.winnerId).toBe(drive.winnerId);
        // 名次只有玩家 id 和剩余张数
        for (const ranking of result.rankings) {
          expect(Object.keys(ranking).sort()).toEqual([
            "handCount",
            "playerId",
          ]);
        }
        // 三人局的名次表；按剩余张数升序，获胜者已出完手牌排第一
        expect(result.rankings).toHaveLength(3);
        const counts = result.rankings.map((ranking) => ranking.handCount);
        expect(counts).toEqual([...counts].sort((a, b) => a - b));
        expect(result.rankings[0]).toEqual({
          playerId: drive.winnerId,
          handCount: 0,
        });
      }
      // 结束那一次的广播照常附带事件，最后一个是 finished
      for (const events of drive.lastEvents) {
        expect(events?.at(-1)?.type).toBe("finished");
      }
      drive.server.close();
    },
  );
});
describe("结算与再来一局", () => {
  /** 自动行动延迟：1.5 秒，见 rooms.ts 的 AUTO_ACTION_DELAY_MS */
  const AUTO_ACTION_DELAY_MS = 1500;

  interface ResultDrive {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    /** 房主视角的最终（结算）快照 */
    finalRoom: RoomSnapshot;
  }

  /**
   * 小明开局就断线（座位保留、由自动行动托管），房主每次发自己视图里的
   * 第一个合法动作、其余推进时钟，直到对局结束。
   */
  function driveToResultWithGuestGone(seed: number): ResultDrive {
    const room = createMatchRoom(seed, {
      heartbeatTimeoutMs: WHOLE_MATCH_HEARTBEAT_NEVER_MS,
    });
    const { server, clock, host, guest, hostPlayerId } = room;
    guest.close();
    let latest = snapshotOf(host.receive());
    let view = latest.match;
    if (view === undefined) {
      throw new Error("对局中快照没有对局视图");
    }
    let guard = 0;
    while (view.phase !== "finished" && guard < 400) {
      guard += 1;
      if (view.currentPlayerId === hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("轮到房主但没有合法动作");
        }
        sendActionMessage(host, action);
      } else {
        clock.advance(AUTO_ACTION_DELAY_MS);
      }
      latest = snapshotOf(host.receive());
      const next = latest.match;
      if (next === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = next;
    }
    if (view.phase !== "finished") {
      throw new Error("对局没有在步数上限内走到已结束");
    }
    return { server, clock, host, finalRoom: latest };
  }

  it("结算里房主再来一局：回到大厅，座位（含断线座位）与房规不变，快照不再有 match，之后能加 AI 再开局", () => {
    // 种子 52：房主 + 断线托管的小明 + AI 能打完一局（一次性枚举；
    // 旧种子 2 在万能牌与 +4 规则下打不完了）
    const { server, host, finalRoom } = driveToResultWithGuestGone(52);
    expect(finalRoom.state).toBe("result");
    // 种子流程前提：小明在对局中断线，座位保留
    const guestSeat = finalRoom.seats.find((seat) => seat.nickname === "小明");
    expect(guestSeat?.connected).toBe(false);

    host.send({ type: "rematch" });
    const room = snapshotOf(host.receive());
    expect(room.state).toBe("lobby");
    expect("match" in room).toBe(false);
    // 座位与房规不变：断线的小明和 AI 座位都还在，仍然标为断线
    expect(
      room.seats.map((seat) => [seat.nickname, seat.isAi, seat.connected]),
    ).toEqual(
      finalRoom.seats.map((seat) => [seat.nickname, seat.isAi, seat.connected]),
    );
    expect(room.houseRules).toEqual(finalRoom.houseRules);
    expect(room.hostPlayerId).toBe(finalRoom.hostPlayerId);

    // 回到大厅之后能添加 AI、再来一局
    host.send({ type: "add_ai" });
    const withAi = snapshotOf(host.receive());
    expect(withAi.state).toBe("lobby");
    expect(withAi.seats).toHaveLength(finalRoom.seats.length + 1);
    host.send({ type: "start_match" });
    const nextMatch = snapshotOf(host.receive());
    expect(nextMatch.state).toBe("match");
    expect(nextMatch.match).toBeDefined();
    server.close();
  });

  it("结算里非房主发 rematch 收到 not_host；再来一局回到大厅后再发收到 not_in_result", () => {
    const drive = driveWholeMatch(20);
    // 结算里非房主发 rematch：拒绝且不下发新快照
    drive.guest.send({ type: "rematch" });
    expect(drive.guest.receive()).toEqual([
      { type: "error", code: "not_host", message: "只有房主可以这样做" },
    ]);
    expect(drive.host.receive()).toEqual([]);

    // 房主再来一局回到大厅后，再发 rematch 收到 not_in_result
    drive.host.send({ type: "rematch" });
    expect(snapshotOf(drive.host.receive()).state).toBe("lobby");
    drive.guest.receive();
    drive.host.send({ type: "rematch" });
    expect(drive.host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_result",
        message: "只有对局结束后才能再来一局",
      },
    ]);
    drive.server.close();
  });

  it("大厅和对局中房主发 rematch 都收到 not_in_result", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    host.receive();
    host.send({ type: "rematch" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_result",
        message: "只有对局结束后才能再来一局",
      },
    ]);
    // 对局中同样拒绝
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "start_match" });
    host.receive();
    host.send({ type: "rematch" });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_result",
        message: "只有对局结束后才能再来一局",
      },
    ]);
    server.close();
  });

  /**
   * 房主加 AI 的房间打到对局结束；种子 56（两个 AI）能打完。
   * 房主每次发自己视图里的第一个合法动作，AI 靠推进时钟。
   */
  function driveSoloToResult(
    seed: number,
    aiCount: number,
  ): {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    roomCode: string;
    finalRoom: RoomSnapshot;
  } {
    const room = createSoloMatchRoom(seed, aiCount);
    const { server, clock, host, roomCode, hostPlayerId, hostView } = room;
    let latest: RoomSnapshot | undefined;
    let view = hostView;
    let guard = 0;
    while (view.phase !== "finished" && guard < 400) {
      guard += 1;
      if (view.currentPlayerId === hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("轮到房主但没有合法动作");
        }
        sendActionMessage(host, action);
      } else {
        clock.advance(AUTO_ACTION_DELAY_MS);
      }
      latest = snapshotOf(host.receive());
      const next = latest.match;
      if (next === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = next;
    }
    if (latest === undefined || view.phase !== "finished") {
      throw new Error("对局没有在步数上限内走到已结束");
    }
    return { server, clock, host, roomCode, finalRoom: latest };
  }

  it("结算里非房主断线按大厅处理：座位保留、标为断线（到期移出见断线保留与托管 B7）", () => {
    const drive = driveWholeMatch(20);
    drive.guest.close();
    const room = snapshotOf(drive.host.receive());
    expect(room.state).toBe("result");
    expect(room.seats.map(nicknameOf)).toEqual(["房主", "小明", "AI1"]);
    expect(room.seats.map((seat) => seat.connected)).toEqual([
      true,
      false,
      true,
    ]);
    drive.server.close();
  });

  it("结算里非房主主动离开等同大厅离开：座位释放，离开者能立刻重新建房", () => {
    const drive = driveWholeMatch(20);
    drive.guest.send({ type: "leave_room" });
    const room = snapshotOf(drive.host.receive());
    expect(room.state).toBe("result");
    expect(room.seats.map(nicknameOf)).toEqual(["房主", "AI1"]);
    // 离开者的连接已解绑：能重新建房
    drive.guest.send({ type: "create_room", nickname: "小明" });
    expect(snapshotOf(drive.guest.receive()).state).toBe("lobby");
    drive.server.close();
  });

  it("结算里房主断线：座位保留、房主暂不变（到期才移出并转移）", () => {
    const drive = driveWholeMatch(20);
    drive.host.close();
    const room = snapshotOf(drive.guest.receive());
    expect(room.state).toBe("result");
    expect(room.seats.map(nicknameOf)).toEqual(["房主", "小明", "AI1"]);
    expect(room.seats.map((seat) => seat.connected)).toEqual([
      false,
      true,
      true,
    ]);
    expect(room.hostPlayerId).toBe(room.seats[0]?.playerId);
    drive.server.close();
  });

  it("结算里最后一名真人断线：座位保留 60 秒，到期移出后房间删除（AI 座位不再保留房间）", () => {
    // 种子 56：房主加两个 AI 能打完一局（一次性枚举；旧种子 145 在万能牌与
    // +4 规则下打不完了）
    const { server, clock, host, roomCode, finalRoom } = driveSoloToResult(
      56,
      2,
    );
    expect(finalRoom.state).toBe("result");
    // 结算里最后一名真人断线：座位保留 60 秒
    host.close();
    // 保留期内房间还在：凭码加入仍收到 room_in_match
    const joiner = server.connect();
    joiner.send({ type: "join_room", roomCode, nickname: "路人" });
    expect(joiner.receive()).toEqual([
      {
        type: "error",
        code: "room_in_match",
        message: "该房间正在对局，暂时无法加入",
      },
    ]);
    clock.advance(60_000);
    const stranger = server.connect();
    stranger.send({ type: "join_room", roomCode, nickname: "路人" });
    expect(stranger.receive()).toEqual([
      {
        type: "error",
        code: "room_not_found",
        message: "房间码不存在，请检查后重试",
      },
    ]);
    server.close();
  });

  it("结算里 add_ai、remove_seat 收到 not_in_lobby，凭房间码加入收到 room_in_match", () => {
    const drive = driveWholeMatch(20);
    expect(drive.finalRooms[0]?.state).toBe("result");
    drive.host.send({ type: "add_ai" });
    expect(drive.host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_lobby",
        message: "只有在大厅里才能这样做",
      },
    ]);
    const aiPlayerId =
      drive.finalRooms[0]?.seats.find((seat) => seat.isAi)?.playerId ?? "";
    drive.host.send({ type: "remove_seat", playerId: aiPlayerId });
    expect(drive.host.receive()).toEqual([
      {
        type: "error",
        code: "not_in_lobby",
        message: "只有在大厅里才能这样做",
      },
    ]);
    const stranger = drive.server.connect();
    stranger.send({
      type: "join_room",
      roomCode: drive.roomCode,
      nickname: "路人",
    });
    expect(stranger.receive()).toEqual([
      {
        type: "error",
        code: "room_in_match",
        message: "该房间正在对局，暂时无法加入",
      },
    ]);
    drive.server.close();
  });
});

describe("断线", () => {
  // 断线分流（保留/托管/转移）的行为见「断线保留与托管」一组；
  // 这里只断言断线那一刻大厅里的即时变化。
  it("非房主在大厅断线：座位保留、标为断线，其余真人收到新快照", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    guest.close();
    expect(guest.isOpen).toBe(false);
    const hostRoom = snapshotOf(host.receive());
    expect(hostRoom.seats.map(nicknameOf)).toEqual(["房主", "小明"]);
    expect(hostRoom.seats.map((seat) => seat.connected)).toEqual([true, false]);
    server.close();
  });

  it("房主在大厅断线：座位保留、房主暂不变（到期才移出并转移）", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "甲" });
    guest.receive();
    host.receive();

    host.close();
    const guestRoom = snapshotOf(guest.receive());
    expect(guestRoom.seats.map(nicknameOf)).toEqual(["房主", "甲"]);
    expect(guestRoom.seats.map((seat) => seat.connected)).toEqual([
      false,
      true,
    ]);
    expect(guestRoom.hostPlayerId).toBe(guestRoom.seats[0]?.playerId);
    expect(guestRoom.you.playerId).toBe(guestRoom.seats[1]?.playerId);
    server.close();
  });
});

describe("对局中断线", () => {
  it("对局中真人断线：座位保留、connected 变 false，其余真人收到新快照", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "start_match" });
    const before = snapshotOf(host.receive());
    expect(before.state).toBe("match");
    expect(before.seats.map((seat) => seat.connected)).toEqual([
      true,
      true,
      true,
    ]);

    guest.close();
    const after = snapshotOf(host.receive());
    expect(after.state).toBe("match");
    expect(after.seats).toHaveLength(3);
    expect(after.seats.map((seat) => seat.connected)).toEqual([
      true,
      false,
      true,
    ]);
    // 座位和对局视图的座位都还在：人数没有变
    expect(after.seats.map(nicknameOf)).toEqual(before.seats.map(nicknameOf));
    expect(after.match?.players).toHaveLength(3);
    expect(after.match?.players.map((player) => player.handCount)).toEqual(
      before.match?.players.map((player) => player.handCount),
    );
    server.close();
  });

  it("对局中所有真人都断线：房间保留，凭码加入收到 room_in_match 而不是 room_not_found", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "start_match" });
    host.receive();

    host.close();
    const joiner = server.connect();
    joiner.send({ type: "join_room", roomCode, nickname: "小明" });
    expect(joiner.receive()).toEqual([
      {
        type: "error",
        code: "room_in_match",
        message: "该房间正在对局，暂时无法加入",
      },
    ]);
    server.close();
  });

  it("大厅里断线座位保留、标为断线，AI 座位不受影响", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    host.send({ type: "add_ai" });
    host.receive();
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    guest.close();
    const room = snapshotOf(host.receive());
    expect(room.state).toBe("lobby");
    expect(room.seats.map(nicknameOf)).toEqual(["房主", "AI1", "小明"]);
    expect(room.seats.map((seat) => seat.connected)).toEqual([
      true,
      true,
      false,
    ]);
    server.close();
  });
});

describe("重连与挤下线", () => {
  const ROOM_NOT_FOUND_ERROR = {
    type: "error",
    code: "room_not_found",
    message: "房间码不存在，请检查后重试",
  } as const;

  /**
   * 建「房主 + 小明 + AI」的对局房间，保留两边的凭据与座位 id。
   * seed 1 开局轮到房主（seed 3 轮到小明），供断线与接管场景使用。
   * 要推进时钟的用例把心跳超时放大，避免连接在断言中途被判超时移出。
   */
  function createReconnectMatchRoom(
    seed: number,
    options?: { heartbeatTimeoutMs?: number },
  ) {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(seed),
      heartbeatTimeoutMs: options?.heartbeatTimeoutMs,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const guestCredential = credentialOf(guest.receive());
    host.receive();
    host.send({ type: "add_ai" });
    const aiPlayerId = snapshotOf(host.receive()).seats[2]?.playerId ?? "";
    guest.receive();
    host.send({ type: "start_match" });
    const hostRoom = snapshotOf(host.receive());
    const guestRoom = snapshotOf(guest.receive());
    const hostView = hostRoom.match;
    const guestView = guestRoom.match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    return {
      server,
      clock,
      host,
      guest,
      guestCredential,
      roomCode,
      hostPlayerId: hostRoom.you.playerId,
      guestPlayerId: guestRoom.you.playerId,
      aiPlayerId,
      hostView,
      guestView,
    };
  }

  it("对局中断线后凭据重连成功：依次收到原凭据和不带事件的完整快照，座位回到在线（B1）", () => {
    const room = createReconnectMatchRoom(1);
    room.guest.close();
    // 房主行动一次：对局事件积到断线的客人名下，重连的第一份快照不带旧事件
    sendActionMessage(room.host, room.hostView.legalActions[0]);
    snapshotOf(room.host.receive());

    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.guestCredential });
    const messages = reconnected.receive();
    expect(messages.map((message) => message.type)).toEqual([
      "room_joined",
      "room_snapshot",
    ]);
    expect(credentialOf(messages)).toBe(room.guestCredential);
    const snapshotMessage = snapshotMessageOf(messages);
    expect(snapshotMessage.events).toBeUndefined();
    const roomAfter = snapshotMessage.room;
    expect(roomAfter.state).toBe("match");
    expect(roomAfter.you.playerId).toBe(room.guestPlayerId);
    const guestSeat = roomAfter.seats.find(
      (seat) => seat.playerId === room.guestPlayerId,
    );
    expect(guestSeat?.connected).toBe(true);
    expect(guestSeat?.takeover).toBe(false);
    // 手牌是自己的：开局 7 张，断线期间没人动他的牌
    expect(roomAfter.match?.hand).toEqual(room.guestView.hand);

    // 同房间的房主收到座位回到在线的快照
    const hostRoom = snapshotOf(room.host.receive());
    expect(
      hostRoom.seats.find((seat) => seat.playerId === room.guestPlayerId)
        ?.connected,
    ).toBe(true);
    room.server.close();
  });

  it("凭据无效收到 room_not_found，房间状态不变（B2）", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    snapshotOf(host.receive());
    const stranger = server.connect();
    stranger.send({ type: "reconnect", credential: "no-such-credential" });
    expect(stranger.receive()).toEqual([ROOM_NOT_FOUND_ERROR]);
    // 没有广播：房间没有任何变化
    expect(host.receive()).toEqual([]);
    server.close();
  });

  it("房间删除后用旧凭据重连收到 room_not_found（B3）", () => {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(7),
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const credential = credentialOf(host.receive());
    // 唯一真人在大厅断开：座位保留 60 秒，到期移出、房间随之删除
    host.close();
    clock.advance(60_000);
    const joiner = server.connect();
    joiner.send({ type: "reconnect", credential });
    expect(joiner.receive()).toEqual([ROOM_NOT_FOUND_ERROR]);
    server.close();
  });

  it("已在房间里的连接发 reconnect 收到 already_in_room，座位不变（B4）", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const joined = host.receive();
    const credential = credentialOf(joined);
    const before = snapshotOf(joined);
    host.send({ type: "reconnect", credential });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "already_in_room",
        message: "你已经在房间里了，请先离开当前房间",
      },
    ]);
    // 没有广播，座位仍是原来那些
    expect(host.receive()).toEqual([]);
    const guest = server.connect();
    guest.send({
      type: "join_room",
      roomCode: before.roomCode,
      nickname: "小明",
    });
    guest.receive();
    expect(snapshotOf(host.receive()).seats.map(nicknameOf)).toEqual([
      "房主",
      "小明",
    ]);
    server.close();
  });

  it("同一座位被新连接接管：旧连接收到 kicked(replaced) 被关闭，后续消息不再影响房间（B5）", () => {
    const room = createReconnectMatchRoom(3);
    const guestAction = room.guestView.legalActions[0];

    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.guestCredential });
    // 旧连接收到 replaced 并被服务器关闭
    expect(room.guest.receive()).toEqual([
      { type: "kicked", reason: "replaced" },
    ]);
    expect(room.guest.isOpen).toBe(false);
    expect(room.guest.closedByServer).toBe(true);
    reconnected.receive();
    // 重连本身触发的广播也消费掉，后面只看注入消息引起的变化
    room.host.receive();

    // 旧连接此后发来的消息按没加入房间处理：摸牌和离开都改变不了房间
    room.guest.sendAfterServerClose({ type: "draw" });
    room.guest.sendAfterServerClose({ type: "leave_room" });
    expect(room.host.receive()).toEqual([]);
    expect(reconnected.receive()).toEqual([]);

    // 新连接此后能正常行动
    sendActionMessage(reconnected, guestAction);
    const hostRoom = snapshotOf(room.host.receive());
    expect(hostRoom.state).toBe("match");
    room.server.close();
  });

  it("主动离开后用旧凭据重连收到 room_not_found（B6）", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const credential = credentialOf(guest.receive());
    host.receive();
    guest.send({ type: "leave_room" });
    guest.receive();
    host.receive();
    const reconnected = server.connect();
    reconnected.send({ type: "reconnect", credential });
    expect(reconnected.receive()).toEqual([ROOM_NOT_FOUND_ERROR]);
    server.close();
  });

  it("重连后收回控制权：座位的自动行动定时器被取消，不会被托管行动（B8）", () => {
    const room = createReconnectMatchRoom(3);
    room.guest.close();
    // 开局轮到小明，断线后他的托管定时器已排上；房主收到断线快照
    snapshotOf(room.host.receive());

    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.guestCredential });
    reconnected.receive();
    room.host.receive();

    // 推过自动行动延迟：如果定时器没被取消，这里会替小明出牌或摸牌并广播
    room.clock.advance(1500 + 500);
    expect(room.host.receive()).toEqual([]);
    expect(reconnected.receive()).toEqual([]);
    room.server.close();
  });

  it("对局中断线重连且正轮到他：快照带从重连时刻起算的 30 秒期限，到点代为行动", () => {
    // 种子 3：开局轮到小明
    const room = createReconnectMatchRoom(3, {
      heartbeatTimeoutMs: 24 * 60 * 60 * 1000,
    });
    const TURN_TIMER_MS = 30_000;
    expect(room.guestView.currentPlayerId).toBe(room.guestPlayerId);
    room.guest.close();
    // 断线期间轮到他：托管接管，快照没有期限
    const offline = snapshotMessageOf(room.host.receive());
    expect(offline.turnDeadline).toBeNull();

    // 在托管行动（1.5 秒）之前重连：期限从重连时刻重新起算
    room.clock.advance(500);
    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.guestCredential });
    const messages = reconnected.receive();
    expect(messages.map((message) => message.type)).toEqual([
      "room_joined",
      "room_snapshot",
    ]);
    const back = snapshotMessageOf(messages);
    expect(back.serverTime).toBe(500);
    expect(back.turnDeadline).toBe(500 + TURN_TIMER_MS);
    snapshotOf(room.host.receive());

    // 旧期限早已不在；重连起算的期限到点才代作
    room.clock.advance(TURN_TIMER_MS - 1);
    expect(reconnected.receive()).toEqual([]);
    expect(room.host.receive()).toEqual([]);

    room.clock.advance(1);
    const guestMessages = reconnected.receive();
    // 等待出牌期限到点：代为摸一张并放弃出摸到的牌，回合交给房主
    expect(eventsOf(guestMessages)).toEqual([
      { type: "drew", playerId: room.guestPlayerId, count: 1 },
    ]);
    expect(snapshotOf(guestMessages).match?.currentPlayerId).toBe(
      room.hostPlayerId,
    );
    room.server.close();
  });
});

describe("断线保留与托管", () => {
  /** 大厅断线的保留时长：规格定为 60 秒（LOBBY_DISCONNECT_GRACE_MS） */
  const GRACE_MS = 60_000;
  /** 自动行动延迟：与 rooms.ts 的 AUTO_ACTION_DELAY_MS 一致 */
  const AUTO_DELAY_MS = 1500;
  // 凡要推进时钟的测试都把心跳超时放大到 24 小时：断线保留由假时钟驱动，
  // 不被默认 30 秒心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;
  const ROOM_NOT_FOUND = {
    type: "error",
    code: "room_not_found",
    message: "房间码不存在，请检查后重试",
  } as const;

  interface LobbyRoom {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    guest: FakeClient;
    roomCode: string;
    hostCredential: string;
    guestCredential: string;
    hostPlayerId: string;
    guestPlayerId: string;
  }

  /** 建「房主 + 小明」两真人大厅房，保留双方凭据与座位 id */
  function createLobbyRoom(seed: number): LobbyRoom {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(seed),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const joined = host.receive();
    const roomCode = snapshotOf(joined).roomCode;
    const hostCredential = credentialOf(joined);
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const guestCredential = credentialOf(guest.receive());
    const lobby = snapshotOf(host.receive());
    return {
      server,
      clock,
      host,
      guest,
      roomCode,
      hostCredential,
      guestCredential,
      hostPlayerId: lobby.you.playerId,
      guestPlayerId: lobby.seats[1]?.playerId ?? "",
    };
  }

  /** 给大厅房加一个 AI 并开局，返回 AI 的座位 id */
  function startMatchWithAi(room: LobbyRoom): string {
    room.host.send({ type: "add_ai" });
    const aiPlayerId = snapshotOf(room.host.receive()).seats[2]?.playerId ?? "";
    room.guest.receive();
    room.host.send({ type: "start_match" });
    const opening = snapshotOf(room.host.receive());
    if (opening.match === undefined) {
      throw new Error("开局后没有对局视图");
    }
    room.guest.receive();
    return aiPlayerId;
  }

  interface GuestGoneResultDrive {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    guestCredential: string;
    roomCode: string;
    hostPlayerId: string;
    guestPlayerId: string;
    /** 断线那一刻的快照 */
    afterCloseRoom: RoomSnapshot;
    /** 房主视角的结算快照 */
    finalRoom: RoomSnapshot;
  }

  /**
   * 「房主 + 小明 + AI」开局后小明立刻断线（托管），房主每次发自己视图里的
   * 第一个合法动作、其余推进时钟，直到结算。种子 52 能打完（一次性枚举）。
   */
  function driveGuestAwayToResult(seed: number): GuestGoneResultDrive {
    const room = createLobbyRoom(seed);
    startMatchWithAi(room);
    const { server, clock, host, guest, guestCredential } = room;
    guest.close();
    const afterCloseRoom = snapshotOf(host.receive());
    let view = afterCloseRoom.match;
    if (view === undefined) {
      throw new Error("断线后的快照没有对局视图");
    }
    let latest = afterCloseRoom;
    let guard = 0;
    while (view.phase !== "finished" && guard < 400) {
      guard += 1;
      if (view.currentPlayerId === room.hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("轮到房主但没有合法动作");
        }
        sendActionMessage(host, action);
      } else {
        clock.advance(AUTO_DELAY_MS);
      }
      latest = snapshotOf(host.receive());
      const next = latest.match;
      if (next === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = next;
    }
    if (view.phase !== "finished") {
      throw new Error("对局没有在步数上限内走到已结束");
    }
    return {
      server,
      clock,
      host,
      guestCredential,
      roomCode: room.roomCode,
      hostPlayerId: room.hostPlayerId,
      guestPlayerId: room.guestPlayerId,
      afterCloseRoom,
      finalRoom: latest,
    };
  }

  it("大厅断线 60 秒内重连：座位保留、位置和房主不变，保留定时器被取消（B1）", () => {
    const room = createLobbyRoom(7);
    room.guest.close();
    const offline = snapshotOf(room.host.receive());
    expect(offline.seats.map(nicknameOf)).toEqual(["房主", "小明"]);
    expect(offline.seats.map((seat) => seat.connected)).toEqual([true, false]);

    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.guestCredential });
    const messages = reconnected.receive();
    expect(messages.map((message) => message.type)).toEqual([
      "room_joined",
      "room_snapshot",
    ]);
    const back = snapshotOf(messages);
    // 位置不变、房主不变、座位回到在线
    expect(back.seats.map(nicknameOf)).toEqual(["房主", "小明"]);
    expect(back.hostPlayerId).toBe(room.hostPlayerId);
    expect(back.seats.map((seat) => seat.connected)).toEqual([true, true]);
    expect(back.you.playerId).toBe(room.guestPlayerId);
    snapshotOf(room.host.receive());

    // 保留定时器已被取消：推进满 60 秒，房间不再有任何变化
    room.clock.advance(GRACE_MS);
    expect(room.host.receive()).toEqual([]);
    expect(reconnected.receive()).toEqual([]);
    room.server.close();
  });

  it("大厅断线 60 秒到期：座位移出，其他人收到少一人的快照（B2）", () => {
    const room = createLobbyRoom(7);
    room.guest.close();
    snapshotOf(room.host.receive());

    // 差 1 毫秒不满 60 秒：什么都不发生
    room.clock.advance(GRACE_MS - 1);
    expect(room.host.receive()).toEqual([]);

    room.clock.advance(1);
    const hostRoom = snapshotOf(room.host.receive());
    expect(hostRoom.seats.map(nicknameOf)).toEqual(["房主"]);
    room.server.close();
  });

  it("房主在大厅断线 60 秒到期：房主转给加入最早的真人；原房主回来是普通玩家，新房主不变（B3）", () => {
    const room = createLobbyRoom(7);
    room.host.close();
    // 断线那一刻座位保留、房主暂不变
    const offline = snapshotOf(room.guest.receive());
    expect(offline.seats.map(nicknameOf)).toEqual(["房主", "小明"]);
    expect(offline.hostPlayerId).toBe(room.hostPlayerId);

    room.clock.advance(GRACE_MS);
    const transferred = snapshotOf(room.guest.receive());
    expect(transferred.seats.map(nicknameOf)).toEqual(["小明"]);
    expect(transferred.hostPlayerId).toBe(room.guestPlayerId);

    // 座位已被移出：旧凭据重连找不到
    const oldHost = room.server.connect();
    oldHost.send({ type: "reconnect", credential: room.hostCredential });
    expect(oldHost.receive()).toEqual([ROOM_NOT_FOUND]);

    // 原房主凭码加入：新座位排在末尾，是普通玩家；新房主不变（不转回）
    const returning = room.server.connect();
    returning.send({
      type: "join_room",
      roomCode: room.roomCode,
      nickname: "房主",
    });
    const backRoom = snapshotOf(returning.receive());
    expect(backRoom.seats.map(nicknameOf)).toEqual(["小明", "房主"]);
    expect(backRoom.hostPlayerId).toBe(room.guestPlayerId);
    expect(backRoom.you.playerId).not.toBe(backRoom.hostPlayerId);
    room.server.close();
  });

  it("对局中断线：快照标 takeover 与断线，整局由托管打完且结算里有他（B4）", () => {
    const drive = driveGuestAwayToResult(52);
    // 断线那一刻：座位标 takeover 与断线
    const guestSeat = drive.afterCloseRoom.seats.find(
      (seat) => seat.playerId === drive.guestPlayerId,
    );
    expect(guestSeat?.takeover).toBe(true);
    expect(guestSeat?.connected).toBe(false);
    // 整局打完：结算里有他的座位和名次
    expect(drive.finalRoom.state).toBe("result");
    expect(drive.finalRoom.seats.map(nicknameOf)).toContain("小明");
    expect(
      drive.finalRoom.match?.result?.rankings.map(
        (ranking) => ranking.playerId,
      ),
    ).toContain(drive.guestPlayerId);
    drive.server.close();
  });

  it("断线那一刻正好轮到他：自动行动照常在延迟后发生（B5）", () => {
    // 种子 3：开局轮到小明
    const room = createLobbyRoom(3);
    startMatchWithAi(room);
    room.guest.close();
    const offline = snapshotOf(room.host.receive());
    // 断线那一刻立即托管
    expect(
      offline.seats.find((seat) => seat.playerId === room.guestPlayerId)
        ?.takeover,
    ).toBe(true);

    // 差 1 毫秒不满 1.5 秒：托管还没有行动
    room.clock.advance(AUTO_DELAY_MS - 1);
    expect(room.host.receive()).toEqual([]);

    room.clock.advance(1);
    const messages = room.host.receive();
    expect(messages.length).toBeGreaterThanOrEqual(1);
    const firstEvent = eventsOf(messages)?.[0];
    if (firstEvent === undefined || !("playerId" in firstEvent)) {
      throw new Error("托管行动没有产生带玩家的事件");
    }
    expect(firstEvent.playerId).toBe(room.guestPlayerId);
    room.server.close();
  });

  it("对局中断线后重连：takeover 变回 false、connected 变 true，座位名下没有残留定时器（B6）", () => {
    // 种子 3：开局轮到小明，断线后他的托管定时器已排上
    const room = createLobbyRoom(3);
    startMatchWithAi(room);
    room.guest.close();
    const offline = snapshotOf(room.host.receive());
    expect(
      offline.seats.find((seat) => seat.playerId === room.guestPlayerId)
        ?.takeover,
    ).toBe(true);

    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.guestCredential });
    const back = snapshotOf(reconnected.receive());
    const guestSeat = back.seats.find(
      (seat) => seat.playerId === room.guestPlayerId,
    );
    expect(guestSeat?.takeover).toBe(false);
    expect(guestSeat?.connected).toBe(true);
    snapshotOf(room.host.receive());

    // 长时间推进（远超自动行动延迟）：房间状态不再因那个座位变化
    room.clock.advance(25_000);
    expect(room.host.receive()).toEqual([]);
    expect(reconnected.receive()).toEqual([]);
    room.server.close();
  });

  it("对局结束时仍断线：结算里有他，60 秒后移出（B7）", () => {
    const drive = driveGuestAwayToResult(52);
    expect(drive.finalRoom.state).toBe("result");
    expect(
      drive.finalRoom.seats.find(
        (seat) => seat.playerId === drive.guestPlayerId,
      ),
    ).toBeDefined();

    drive.clock.advance(GRACE_MS - 1);
    expect(drive.host.receive()).toEqual([]);

    drive.clock.advance(1);
    const afterExpiry = snapshotOf(drive.host.receive());
    expect(
      afterExpiry.seats.find((seat) => seat.playerId === drive.guestPlayerId),
    ).toBeUndefined();
    expect(afterExpiry.state).toBe("result");
    drive.server.close();
  });

  it("对局结束时仍断线，结算页 60 秒内重连：回到座位、能看到结算，保留定时器被取消（B8）", () => {
    const drive = driveGuestAwayToResult(52);
    // 结算按大厅处理：座位不再标托管（takeover 只在对局中标断线托管）
    expect(
      drive.finalRoom.seats.find(
        (seat) => seat.playerId === drive.guestPlayerId,
      )?.takeover,
    ).toBe(false);
    const reconnected = drive.server.connect();
    reconnected.send({ type: "reconnect", credential: drive.guestCredential });
    const messages = reconnected.receive();
    expect(messages.map((message) => message.type)).toEqual([
      "room_joined",
      "room_snapshot",
    ]);
    const back = snapshotOf(messages);
    expect(back.state).toBe("result");
    expect(back.you.playerId).toBe(drive.guestPlayerId);
    expect(
      back.seats.find((seat) => seat.playerId === drive.guestPlayerId)
        ?.connected,
    ).toBe(true);
    // 结算页能看到结算数据
    expect(back.match?.result).toBeDefined();
    snapshotOf(drive.host.receive());

    // 保留定时器已被取消：推进满 60 秒不再移出
    drive.clock.advance(GRACE_MS);
    expect(drive.host.receive()).toEqual([]);
    expect(reconnected.receive()).toEqual([]);
    drive.server.close();
  });

  it("房主在对局中断线，60 秒到期：房主转移、座位保留、对局继续（B9）", () => {
    // 种子 1：开局轮到房主
    const room = createLobbyRoom(1);
    startMatchWithAi(room);
    const hostId = room.hostPlayerId;
    const guestId = room.guestPlayerId;

    room.host.close();
    const offline = snapshotOf(room.guest.receive());
    expect(
      offline.seats.find((seat) => seat.playerId === hostId)?.takeover,
    ).toBe(true);
    expect(offline.hostPlayerId).toBe(hostId);

    // 60 秒到期：房主转给加入最早的真人（小明），座位和对局都还在
    room.clock.advance(GRACE_MS);
    const transferred = snapshotOf(room.guest.receive());
    expect(transferred.hostPlayerId).toBe(guestId);
    expect(transferred.state).toBe("match");
    expect(transferred.seats).toHaveLength(3);

    // 对局继续：一直推进到结算，新房主不变
    let latest = transferred;
    let guard = 0;
    while (latest.state === "match" && guard < 200) {
      guard += 1;
      room.clock.advance(31_500);
      latest = snapshotOf(room.guest.receive());
    }
    expect(latest.state).toBe("result");
    expect(latest.hostPlayerId).toBe(guestId);
    room.server.close();
  });

  it("房间里只剩一个真人且断线：托管打完，结算 60 秒后移出，没有真人座位时房间删除（B10）", () => {
    // 种子 48：房主断线后纯自动行动能打完一局（一次性枚举）
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(48),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const joined = host.receive();
    const roomCode = snapshotOf(joined).roomCode;
    const credential = credentialOf(joined);
    host.receive();
    host.send({ type: "add_ai" });
    host.receive();
    host.send({ type: "start_match" });
    host.receive();
    host.close();

    const stranger = server.connect();
    /** 路人凭码加入探测房间是否存在：对局/结算 → room_in_match，删除后 → room_not_found */
    const probe = (): string => {
      stranger.send({ type: "join_room", roomCode, nickname: "路人" });
      const first = stranger.receive()[0];
      if (first?.type !== "error") {
        throw new Error("探测没有收到错误");
      }
      return first.code;
    };
    // 唯一真人断线但座位保留：房间不删除
    expect(probe()).toBe("room_in_match");

    // 托管把整局打完；结算 60 秒后唯一真人被移出，剩下的全是 AI 座位，房间删除
    let deleted = false;
    for (let i = 0; i < 600 && !deleted; i += 1) {
      clock.advance(AUTO_DELAY_MS);
      deleted = probe() === "room_not_found";
    }
    expect(deleted).toBe(true);

    // 删除后旧凭据也找不到座位
    const oldHost = server.connect();
    oldHost.send({ type: "reconnect", credential });
    expect(oldHost.receive()).toEqual([ROOM_NOT_FOUND]);
    server.close();
  });

  it("挤下线：旧连接被服务器关闭后房间状态不变，不给那个座位排托管或保留定时器（B11）", () => {
    // 种子 3：开局轮到小明且他在线，新连接把旧连接挤掉
    const room = createLobbyRoom(3);
    startMatchWithAi(room);
    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.guestCredential });
    expect(room.guest.receive()).toEqual([
      { type: "kicked", reason: "replaced" },
    ]);
    expect(room.guest.isOpen).toBe(false);
    expect(room.guest.closedByServer).toBe(true);
    reconnected.receive();
    room.host.receive();

    // 推过自动行动延迟：旧连接的关闭没有触发断线分流，小明不被托管行动
    room.clock.advance(2 * AUTO_DELAY_MS);
    expect(room.host.receive()).toEqual([]);
    expect(reconnected.receive()).toEqual([]);
    room.server.close();
  });

  it("大厅断线的真人在 60 秒到期前被房主移出：定时器被取消，之后推进时钟不再变化（B12）", () => {
    const room = createLobbyRoom(7);
    room.guest.close();
    snapshotOf(room.host.receive());
    room.host.send({ type: "remove_seat", playerId: room.guestPlayerId });
    const hostRoom = snapshotOf(room.host.receive());
    expect(hostRoom.seats.map(nicknameOf)).toEqual(["房主"]);

    // 推进满 60 秒：保留定时器已被取消，不再有任何变化
    room.clock.advance(GRACE_MS);
    expect(room.host.receive()).toEqual([]);
    room.server.close();
  });

  it("大厅保留时长可注入：注入 5 秒时 5 秒到期移出，期限前不动", () => {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(7),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      lobbyDisconnectGraceMs: 5_000,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    guest.close();
    host.receive();
    clock.advance(4_999);
    expect(host.receive()).toEqual([]);
    clock.advance(1);
    expect(snapshotOf(host.receive()).seats.map(nicknameOf)).toEqual(["房主"]);
    server.close();
  });

  it("房主在对局中断线 60 秒到期转移后重连：他仍是普通玩家，新房主不变（不转回）", () => {
    // 种子 1：开局轮到房主
    const room = createLobbyRoom(1);
    startMatchWithAi(room);
    const hostId = room.hostPlayerId;
    const guestId = room.guestPlayerId;

    room.host.close();
    const offline = snapshotOf(room.guest.receive());
    expect(offline.hostPlayerId).toBe(hostId);
    expect(
      offline.seats.find((seat) => seat.playerId === hostId)?.connected,
    ).toBe(false);

    // 60 秒到期：房主转给加入最早的真人（小明），座位和对局保留
    room.clock.advance(GRACE_MS);
    const transferred = snapshotOf(room.guest.receive());
    expect(transferred.hostPlayerId).toBe(guestId);
    expect(transferred.seats).toHaveLength(3);

    // 原房主凭原凭据重连：座位回到在线，房主不转回
    const reconnected = room.server.connect();
    reconnected.send({ type: "reconnect", credential: room.hostCredential });
    const messages = reconnected.receive();
    expect(messages.map((message) => message.type)).toEqual([
      "room_joined",
      "room_snapshot",
    ]);
    const back = snapshotOf(messages);
    expect(back.you.playerId).toBe(hostId);
    expect(back.hostPlayerId).toBe(guestId);
    expect(back.seats.find((seat) => seat.playerId === hostId)?.connected).toBe(
      true,
    );
    expect(back.seats.find((seat) => seat.playerId === hostId)?.takeover).toBe(
      false,
    );

    // 之后再推进 60 秒：没有再次转移，新房主一直是小明
    room.clock.advance(GRACE_MS);
    const latest = snapshotOf(reconnected.receive());
    expect(latest.hostPlayerId).toBe(guestId);
    room.server.close();
  });
});

describe("房间删除与空闲过期", () => {
  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  // 心跳超时会先于空闲过期把连接关掉；这里放大它，让过期只由房间空闲驱动
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

  function createServerWithClock(): {
    clock: FakeClock;
    server: TestServer;
  } {
    const clock = createFakeClock();
    return {
      clock,
      server: createTestServer({
        clock,
        random: createFakeRandomSource(7),
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      }),
    };
  }

  it("最后一名真人离开后房间被删除，之后凭码加入收到 room_not_found", () => {
    const server = createServer(7);
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    host.send({ type: "leave_room" });
    const stranger = server.connect();
    stranger.send({ type: "join_room", roomCode, nickname: "小明" });
    expect(stranger.receive()).toEqual([
      {
        type: "error",
        code: "room_not_found",
        message: "房间码不存在，请检查后重试",
      },
    ]);
    server.close();
  });

  it("房主是唯一真人时断线：座位保留 60 秒，到期移出后房间被删除（AI 座位不再保留房间）", () => {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(7),
      heartbeatTimeoutMs: 24 * 60 * 60 * 1000,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    host.send({ type: "add_ai" });
    host.receive();

    host.close();
    // 到期：最后一名真人被移出，剩下的全是 AI 座位，房间删除
    clock.advance(60_000);
    const stranger = server.connect();
    stranger.send({ type: "join_room", roomCode, nickname: "小明" });
    expect(stranger.receive()).toEqual([
      {
        type: "error",
        code: "room_not_found",
        message: "房间码不存在，请检查后重试",
      },
    ]);
    server.close();
  });

  it("空闲 2 小时的房间被删除：房内真人收到 room_expired 并解绑，之后能重新建房", () => {
    const { clock, server } = createServerWithClock();
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    clock.advance(TWO_HOURS_MS);
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "room_expired",
        message: "房间因长时间空闲已关闭",
      },
    ]);

    // 解绑之后能重新建房
    host.send({ type: "create_room", nickname: "房主" });
    expect(snapshotOf(host.receive()).roomCode).toMatch(ROOM_CODE_PATTERN);
    // 旧房间码已不存在
    const stranger = server.connect();
    stranger.send({ type: "join_room", roomCode, nickname: "小明" });
    expect(stranger.receive()).toEqual([
      {
        type: "error",
        code: "room_not_found",
        message: "房间码不存在，请检查后重试",
      },
    ]);
    server.close();
  });

  it("已经离开的连接不会收到旧房间的 room_expired，房间照常对留守者过期", () => {
    const { clock, server } = createServerWithClock();
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    guest.send({ type: "leave_room" });
    host.receive();

    clock.advance(TWO_HOURS_MS);
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "room_expired",
        message: "房间因长时间空闲已关闭",
      },
    ]);
    // 小明已经离开：旧房间的过期提示不会发给他
    expect(guest.receive()).toEqual([]);
    server.close();
  });

  it("空闲计时从最近一次变化重新起算：期间有人加入则从加入时刻重新计时", () => {
    const { clock, server } = createServerWithClock();
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;

    clock.advance((TWO_HOURS_MS / 4) * 3);
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    // 距创建已 3 小时，但距最近一次变化（加入）只有 1.5 小时：房间还在
    clock.advance((TWO_HOURS_MS / 4) * 3);
    expect(host.receive()).toEqual([]);
    expect(guest.receive()).toEqual([]);

    // 再过半小时，距加入满 2 小时：过期删除
    clock.advance(TWO_HOURS_MS / 4);
    const expectedExpiry = [
      {
        type: "error",
        code: "room_expired",
        message: "房间因长时间空闲已关闭",
      },
    ];
    expect(host.receive()).toEqual(expectedExpiry);
    expect(guest.receive()).toEqual(expectedExpiry);
    server.close();
  });

  it("离开再加入、被移出再加入的全程，任何真人收到的消息里都不出现别人的凭据", () => {
    const server = createServer(7);
    const clients: FakeClient[] = [];
    const logs: string[][] = [];
    const credentials: string[][] = [];

    // 收走所有还挂着的消息，记进各自的完整收件记录
    const record = (): void => {
      for (const [index, client] of clients.entries()) {
        for (const message of client.receive()) {
          logs[index].push(JSON.stringify(message));
        }
      }
    };

    const host = server.connect();
    clients.push(host);
    logs.push([]);
    credentials.push([]);
    host.send({ type: "create_room", nickname: "房主" });
    const hostMessages = host.receive();
    credentials[0].push(credentialOf(hostMessages));
    for (const message of hostMessages) {
      logs[0].push(JSON.stringify(message));
    }
    const roomCode = snapshotOf(hostMessages).roomCode;

    const guest = server.connect();
    clients.push(guest);
    logs.push([]);
    credentials.push([]);
    let guestPlayerId: string;
    const joinAsGuest = (): string => {
      guest.send({ type: "join_room", roomCode, nickname: "小明" });
      const messages = guest.receive();
      const credential = credentialOf(messages);
      guestPlayerId = snapshotOf(messages).you.playerId;
      credentials[1].push(credential);
      for (const message of messages) {
        logs[1].push(JSON.stringify(message));
      }
      record();
      return credential;
    };

    const firstCredential = joinAsGuest();

    // 离开后凭码再加入：新凭据
    guest.send({ type: "leave_room" });
    record();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    const rejoinedMessages = guest.receive();
    const rejoinedCredential = credentialOf(rejoinedMessages);
    expect(rejoinedCredential).not.toBe(firstCredential);
    // 重加入是新的座位：记下新 playerId，下面要移出的是当前座位
    guestPlayerId = snapshotOf(rejoinedMessages).you.playerId;
    credentials[1].push(rejoinedCredential);
    for (const message of rejoinedMessages) {
      logs[1].push(JSON.stringify(message));
    }
    record();

    // 被移出后再加入：又是一份新凭据
    host.send({ type: "remove_seat", playerId: guestPlayerId });
    record();
    joinAsGuest();

    // 每个人的完整记录里有自己的全部凭据，但绝没有别人的
    for (let i = 0; i < logs.length; i += 1) {
      const log = logs[i].join("\n");
      for (const credential of credentials[i]) {
        expect(log).toContain(credential);
      }
      for (let j = 0; j < credentials.length; j += 1) {
        if (j !== i) {
          for (const credential of credentials[j]) {
            expect(log).not.toContain(credential);
          }
        }
      }
    }
    server.close();
  });
});

describe("空闲只由真人操作重排", () => {
  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  // 心跳超时放大到 24 小时：过期只由房间空闲驱动，不被心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;
  const ROOM_EXPIRED_ERROR = {
    type: "error",
    code: "room_expired",
    message: "房间因长时间空闲已关闭",
  };

  function createExpiryServer(): { clock: FakeClock; server: TestServer } {
    const clock = createFakeClock();
    return {
      clock,
      server: createTestServer({
        clock,
        random: createFakeRandomSource(7),
        heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      }),
    };
  }

  /**
   * 路人凭码探测房间是否还在：对局中和结算都拒绝加入并回 room_in_match，
   * 删除后回 room_not_found。只对非大厅房间用（大厅里探测会真的加入）。
   */
  function probeWith(server: TestServer, roomCode: string): string {
    const stranger = server.connect();
    stranger.send({ type: "join_room", roomCode, nickname: "路人" });
    const first = stranger.receive()[0];
    if (first?.type !== "error") {
      throw new Error("探测没有收到错误");
    }
    return first.code;
  }

  it("两个真人对局里都不操作：超时代作不续命，满 2 小时双方收到 room_expired，房间被删除", () => {
    const { clock, server } = createExpiryServer();
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({ type: "start_match" });
    host.receive();
    guest.receive();

    // 前 2 小时里回合计时持续替两位真人代摸（超时代作），房间仍在对局中：
    // 双方收到的快照带着代摸产生的 drew 事件
    clock.advance(TWO_HOURS_MS - 1_000);
    for (const client of [host, guest]) {
      const messages = client.receive();
      expect(messages.length).toBeGreaterThan(0);
      expect(eventsOf(messages)?.some((event) => event.type === "drew")).toBe(
        true,
      );
      expect(snapshotOf(messages).state).toBe("match");
    }

    // 最后 1 秒只发生空闲过期：双方收到 room_expired，房间删除
    clock.advance(1_000);
    expect(host.receive()).toEqual([ROOM_EXPIRED_ERROR]);
    expect(guest.receive()).toEqual([ROOM_EXPIRED_ERROR]);
    expect(probeWith(server, roomCode)).toBe("room_not_found");
    server.close();
  });

  it("两个真人每 29 秒就有一次操作：累计推进超过 2 小时房间仍在", () => {
    const { clock, server } = createExpiryServer();
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({ type: "start_match" });
    const hostOpening = snapshotOf(host.receive());
    const guestOpening = snapshotOf(guest.receive());
    const hostView = hostOpening.match;
    const guestView = guestOpening.match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    const entrants = [
      { client: host, id: hostOpening.you.playerId, view: hostView },
      { client: guest, id: guestOpening.you.playerId, view: guestView },
    ];

    // 每 29 秒轮到谁谁就操作（等待出牌摸一张、等待出摸到的牌保留），
    // 谁都不让回合计时代作，操作间隔始终小于 30 秒期限
    const TICK_MS = 29_000;
    const actedBy = new Set<string>();
    for (let at = TICK_MS; at <= TWO_HOURS_MS + TICK_MS; at += TICK_MS) {
      clock.advance(TICK_MS);
      for (const entry of entrants) {
        for (const message of entry.client.receive()) {
          if (message.type === "room_snapshot") {
            const match = message.room.match;
            if (match !== undefined) {
              entry.view = match;
            }
          }
        }
      }
      const current = entrants.find(
        (entry) =>
          entry.view.phase !== "finished" &&
          entry.view.currentPlayerId === entry.id,
      );
      if (current === undefined) {
        throw new Error("没有轮到的真人");
      }
      if (current.view.phase === "awaiting_play") {
        current.client.send({ type: "draw" });
      } else if (current.view.phase === "awaiting_play_drawn") {
        current.client.send({ type: "keep_drawn" });
      } else {
        throw new Error(`出现意料之外的阶段 ${current.view.phase}`);
      }
      actedBy.add(current.id);
    }

    // 两人都一直在操作；累计推进 2 小时 + 29 秒，房间还在对局中
    expect(actedBy).toEqual(new Set(entrants.map((entry) => entry.id)));
    expect(probeWith(server, roomCode)).toBe("room_in_match");
    // 双方只摸不出：手牌都比开局的多，对局确实一直在进行
    for (const entry of entrants) {
      const hand = entry.view.players.find(
        (player) => player.playerId === entry.id,
      )?.handCount;
      expect(hand).toBeGreaterThan(7);
    }
    server.close();
  });

  it("真人加 AI 的单机对局：真人持续操作时房间不过期，结算后满 2 小时（自最后一次真人操作）才过期", () => {
    const clock = createFakeClock();
    // 自动行动延迟放大到 10 分钟：AI 连续行动拉开很长的无真人操作间隔
    const AUTO_MS = 600_000;
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(56),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      autoActionDelayMs: AUTO_MS,
    });
    // 种子 56：房主加两个 AI，房主每次挑第一个合法动作能打完整局
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    for (let i = 0; i < 2; i += 1) {
      host.send({ type: "add_ai" });
      host.receive();
    }
    host.send({ type: "start_match" });
    let view = snapshotOf(host.receive()).match;
    if (view === undefined) {
      throw new Error("开局后没有对局视图");
    }
    const hostPlayerId = view.players.find((seat) => !seat.isAi)?.playerId;
    if (hostPlayerId === undefined) {
      throw new Error("开局后没有真人座位");
    }
    // 真人每次行动都重排空闲定时器：记下最后一次真人操作的时刻
    let lastHumanActAt = clock.now();
    let guard = 0;
    while (view.phase !== "finished" && guard < 400) {
      guard += 1;
      if (view.currentPlayerId === hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("轮到房主但没有合法动作");
        }
        sendActionMessage(host, action);
        lastHumanActAt = clock.now();
      } else {
        clock.advance(AUTO_MS);
      }
      const latest = snapshotOf(host.receive()).match;
      if (latest === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = latest;
    }
    if (view.phase !== "finished") {
      throw new Error("对局没有在步数上限内走到已结束");
    }

    // 过期时刻 = 最后一次真人操作 + 2 小时；到期前 1 分钟房间仍在结算页
    const gapMs = lastHumanActAt + TWO_HOURS_MS - clock.now();
    expect(gapMs).toBeGreaterThanOrEqual(0);
    clock.advance(Math.max(0, gapMs - 60_000));
    expect(probeWith(server, roomCode)).toBe("room_in_match");
    clock.advance(gapMs - Math.max(0, gapMs - 60_000));
    expect(host.receive()).toEqual([ROOM_EXPIRED_ERROR]);
    expect(probeWith(server, roomCode)).toBe("room_not_found");
    server.close();
  });

  it("大厅里两个真人都不动：2 小时后过期删除", () => {
    const { clock, server } = createExpiryServer();
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    clock.advance(TWO_HOURS_MS);
    expect(host.receive()).toEqual([ROOM_EXPIRED_ERROR]);
    expect(guest.receive()).toEqual([ROOM_EXPIRED_ERROR]);
    expect(probeWith(server, roomCode)).toBe("room_not_found");
    server.close();
  });

  it("结算页 2 小时无操作：过期删除", () => {
    // 种子 30：两名真人加 AI，真人各挑第一个合法动作能打完整局
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(30),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({ type: "add_ai" });
    guest.receive();
    host.send({ type: "start_match" });
    const hostOpening = snapshotOf(host.receive());
    const guestOpening = snapshotOf(guest.receive());
    const hostView = hostOpening.match;
    const guestView = guestOpening.match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    const clients = new Map<string, FakeClient>([
      [hostOpening.you.playerId, host],
      [guestOpening.you.playerId, guest],
    ]);
    const clientViews = new Map<string, MatchView>([
      [hostOpening.you.playerId, hostView],
      [guestOpening.you.playerId, guestView],
    ]);

    // 真人各发自己视图里的第一个合法动作，轮到 AI 推进时钟，打到结算
    let finished = false;
    let guard = 0;
    while (!finished && guard < 400) {
      guard += 1;
      const current = clientViews.get(
        hostOpening.you.playerId,
      )?.currentPlayerId;
      const client = current === undefined ? undefined : clients.get(current);
      if (current === undefined || client === undefined) {
        // 轮到 AI（或视图还没就绪）：推进自动行动
        clock.advance(1500);
      } else {
        const action = clientViews.get(current)?.legalActions[0];
        if (action === undefined) {
          throw new Error("轮到真人但没有合法动作");
        }
        sendActionMessage(client, action);
      }
      for (const [playerId, entry] of clients) {
        for (const message of entry.receive()) {
          if (message.type === "room_snapshot") {
            const match = message.room.match;
            if (match !== undefined) {
              clientViews.set(playerId, match);
            }
          }
        }
      }
      finished =
        clientViews.get(hostOpening.you.playerId)?.phase === "finished" ||
        clientViews.get(guestOpening.you.playerId)?.phase === "finished";
    }
    expect(finished).toBe(true);

    // 结算页双方都不再操作：满 2 小时过期删除
    clock.advance(TWO_HOURS_MS);
    expect(host.receive()).toEqual([ROOM_EXPIRED_ERROR]);
    expect(guest.receive()).toEqual([ROOM_EXPIRED_ERROR]);
    expect(probeWith(server, roomCode)).toBe("room_not_found");
    server.close();
  });
});

describe("心跳超时与空闲过期同批", () => {
  it("一人停止心跳，一次推进只发生心跳超时移出，另一人不收到 room_expired", () => {
    // 保活循环的时长缩小到原来的 1/10（整体不足 2 小时）：心跳不重排空闲
    // 定时器（空闲只由真人操作重排），空闲过期自加入起算 2 小时，时间线
    // 超过它就会让过期先于保留到期发生。心跳超时仍为 90 秒：保活者即使在
    // 一次 60 秒的推进里发不出消息也不会超时。
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(7),
      heartbeatTimeoutMs: 90_000,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();

    // 两人靠心跳保活到 68_800，此后小明停止心跳。
    // 步长 8_600 小于心跳超时 90_000：循环内的推进不会触发任何心跳定时器。
    while (clock.now() < 68_800) {
      clock.advance(8_600);
      guest.send({ type: "heartbeat" });
      guest.receive();
      host.send({ type: "heartbeat" });
      host.receive();
    }
    // 走到 156_800：小明最后一次心跳排下的定时器（158_800）尚未到期
    clock.advance(88_000);
    // 房主再心跳一轮，把自己的心跳定时器推到 246_800（小明的到期点之后）
    host.send({ type: "heartbeat" });
    host.receive();

    // 一次推进 2 秒到 158_800：小明心跳超时断线，座位保留 60 秒（保留定时器
    // 218_800 到期，本批次不触发）；房主收到座位断线的快照
    clock.advance(2_000);
    expect(guest.isOpen).toBe(false);
    expect(guest.closedByServer).toBe(true);
    expect(guest.receive()).toEqual([]);
    expect(host.isOpen).toBe(true);
    const hostMessages = host.receive();
    expect(hostMessages).toHaveLength(1);
    expect(snapshotOf(hostMessages).seats.map(nicknameOf)).toEqual([
      "房主",
      "小明",
    ]);
    expect(
      snapshotOf(hostMessages).seats.map((seat) => seat.connected),
    ).toEqual([true, false]);

    // 房主心跳一轮，把自己的心跳定时器推到保留到期点之后
    host.send({ type: "heartbeat" });
    host.receive();

    // 再推进 60 秒到 218_800：保留到期小明被移出。移出由保留定时器触发，
    // 是服务器推进，不重排房间空闲定时器；空闲过期（自加入起算 2 小时）
    // 也不得在同一个推进批次里误触发
    clock.advance(60_000);
    const removedMessages = host.receive();
    expect(snapshotOf(removedMessages).seats.map(nicknameOf)).toEqual(["房主"]);

    // 房间还在：陌生人凭码可以加入
    const stranger = server.connect();
    stranger.send({ type: "join_room", roomCode, nickname: "路人" });
    expect(snapshotOf(stranger.receive()).roomCode).toBe(roomCode);
    server.close();
  });
});

describe("AI 贪心策略（整局与托管）", () => {
  const DAY = 24 * 60 * 60 * 1000;
  /** 自动行动延迟：1.5 秒，见 rooms.ts 的 AUTO_ACTION_DELAY_MS */
  const AUTO_ACTION_DELAY_MS = 1500;
  /** 两名只观战真人加两个 AI 能在 3000 次推进内打完的种子（一次性扫描，脚本已删；
   *  种子 7、11、27 打不完，是慢局不是死局） */
  const SPECTATOR_SEEDS = [1, 2, 3, 5, 6];
  /** 能构造「客人轮到出牌、手里有 +4、也有当前颜色的牌」的种子（一次性扫描，脚本已删） */
  const TAKEOVER_SEEDS = [10, 22];

  /**
   * 建一个「房主 + 客人 + aiCount 个 AI」的房间并开始对局。只观战的真人靠
   * 回合计时的期限到点代作推进（房里只有一名真人时没有期限，他的回合会永远
   * 停住，所以观察局放两名真人）；onAutoActionRejected 用来断言策略动作
   * 从不被拒。
   */
  function createSpectatorMatchRoom(
    seed: number,
    aiCount: number,
    options: {
      turnTimerMs: number;
      onAutoActionRejected?: (
        playerId: string,
        action: { type: string },
        reason: string,
      ) => void;
    },
  ): {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    guest: FakeClient;
    hostPlayerId: string;
    guestPlayerId: string;
    hostView: MatchView;
    guestView: MatchView;
  } {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(seed),
      heartbeatTimeoutMs: DAY,
      turnTimerMs: options.turnTimerMs,
      onAutoActionRejected: options.onAutoActionRejected,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "客人" });
    const guestPlayerId = snapshotOf(guest.receive()).you.playerId;
    host.receive();
    for (let i = 0; i < aiCount; i += 1) {
      host.send({ type: "add_ai" });
      host.receive();
      guest.receive();
    }
    host.send({ type: "start_match" });
    const hostView = snapshotOf(host.receive()).match;
    const guestView = snapshotOf(guest.receive()).match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    return {
      server,
      clock,
      host,
      guest,
      // 座位按加入顺序排列：第一个非 AI 座位就是房主
      hostPlayerId: hostView.players.find((seat) => !seat.isAi)?.playerId ?? "",
      guestPlayerId,
      hostView,
      guestView,
    };
  }

  it("AI 对 AI：两名真人只观战零输入，整局自动打到结算，策略动作从不被拒", () => {
    for (const seed of SPECTATOR_SEEDS) {
      const rejected: string[] = [];
      const { server, clock, host, guest } = createSpectatorMatchRoom(seed, 2, {
        turnTimerMs: 1000,
        onAutoActionRejected: (playerId, action, reason) => {
          rejected.push(`${seed}:${playerId}:${action.type}:${reason}`);
        },
      });
      let finished = false;
      let guard = 0;
      while (!finished && guard < 3000) {
        guard += 1;
        clock.advance(AUTO_ACTION_DELAY_MS);
        for (const message of [...host.receive(), ...guest.receive()]) {
          // 整局不允许出现任何错误消息
          expect(message.type).not.toBe("error");
          if (
            message.type === "room_snapshot" &&
            message.room.state === "result"
          ) {
            finished = true;
          }
        }
      }
      if (!finished) {
        throw new Error(`种子 ${seed}：对局没有在 3000 次推进内打到结算`);
      }
      expect(rejected).toEqual([]);
      server.close();
    }
  });

  it("托管断线真人用同一套策略：手里有当前颜色的牌时不出 +4", () => {
    for (const seed of TAKEOVER_SEEDS) {
      const rejected: string[] = [];
      const {
        server,
        clock,
        host,
        guest,
        hostPlayerId,
        guestPlayerId,
        hostView: openingHostView,
        guestView: openingGuestView,
      } = createSpectatorMatchRoom(seed, 2, {
        turnTimerMs: DAY,
        onAutoActionRejected: (playerId, action, reason) => {
          rejected.push(`${seed}:${playerId}:${action.type}:${reason}`);
        },
      });
      // 需要在驱动里追踪客人的最新视图（他的手牌只有他自己看得到）
      let guestView: MatchView | undefined = openingGuestView;
      let hostView: MatchView | undefined = openingHostView;
      // 两名真人都按期限到点的默认动作推进（摸牌/保留/选第一个颜色/接受摸牌），
      // 绝不出牌，直到「客人轮到出牌、手里有 +4、也有当前颜色的牌」出现
      let sceneFound = false;
      let guard = 0;
      while (!sceneFound && guard < 400) {
        guard += 1;
        const current = guestView;
        if (current === undefined) {
          throw new Error(`种子 ${seed}：客人的对局视图丢失`);
        }
        if (current.phase === "finished") {
          throw new Error(`种子 ${seed}：对局在场景出现前就结束了`);
        }
        const isGuestTurn = current.currentPlayerId === guestPlayerId;
        const isHostTurn = current.currentPlayerId === hostPlayerId;
        if (!isGuestTurn && !isHostTurn) {
          // AI 的回合：推进时钟让它行动，真人保持零输入
          clock.advance(AUTO_ACTION_DELAY_MS);
          const aiHost = snapshotOf(host.receive()).match;
          const aiGuest = snapshotOf(guest.receive()).match;
          if (aiHost !== undefined) {
            hostView = aiHost;
          }
          if (aiGuest !== undefined) {
            guestView = aiGuest;
          }
          continue;
        }
        const view = isGuestTurn ? current : (hostView ?? current);
        const hasFour = current.hand.some(
          (card) => card.kind === "wild_draw_four",
        );
        const hasCurrentColor =
          current.currentColor !== null &&
          current.hand.some(
            (card) =>
              card.kind !== "wild" &&
              card.kind !== "wild_draw_four" &&
              card.color === current.currentColor,
          );
        if (
          isGuestTurn &&
          (current.phase === "awaiting_play" ||
            current.phase === "awaiting_play_drawn") &&
          hasFour &&
          hasCurrentColor
        ) {
          sceneFound = true;
          break;
        }
        if (view.phase === "awaiting_play") {
          (isGuestTurn ? guest : host).send({ type: "draw" });
        } else if (view.phase === "awaiting_play_drawn") {
          (isGuestTurn ? guest : host).send({ type: "keep_drawn" });
        } else if (view.phase === "awaiting_draw_response") {
          (isGuestTurn ? guest : host).send({ type: "accept_draw" });
        } else {
          // 响应窗口：出牌者不会是只摸牌的真人，推进时钟让窗口的 AI 出牌者行动
          clock.advance(AUTO_ACTION_DELAY_MS);
        }
        const nextHost = snapshotOf(host.receive()).match;
        const nextGuest = snapshotOf(guest.receive()).match;
        if (nextHost !== undefined) {
          hostView = nextHost;
        }
        if (nextGuest !== undefined) {
          guestView = nextGuest;
        }
      }
      if (!sceneFound) {
        throw new Error(`种子 ${seed}：没有在步数上限内出现托管 +4 场景`);
      }
      // 场景成立：客人断线，座位保留，托管接手替他决定
      guest.close();
      clock.advance(AUTO_ACTION_DELAY_MS);
      const events = eventsOf(host.receive()) ?? [];
      // 客人的托管座位行动了（出牌或摸牌）
      expect(
        events.some(
          (event) => "playerId" in event && event.playerId === guestPlayerId,
        ),
        `种子 ${seed}：托管没有替断线客人行动`,
      ).toBe(true);
      // 同一套策略的 +4 门槛：手里还有当前颜色的牌时绝不出 +4
      expect(
        events.some(
          (event) =>
            event.type === "played" &&
            event.playerId === guestPlayerId &&
            event.card.kind === "wild_draw_four",
        ),
        `种子 ${seed}：托管替手里有当前颜色牌的客人打出了 +4`,
      ).toBe(false);
      expect(rejected).toEqual([]);
      server.close();
    }
  });
});

describe("叠加", () => {
  /**
   * 种子 414：两真人房（叠加开）房主先手，第一张能出的牌是 +2，
   * 小明手里有 +2 能接上。
   */
  const STACK_DRAW_TWO_SEED = 414;
  /**
   * 种子 59：两真人房（叠加开）房主先手出 +2，小明手里只有 +4 没有 +2。
   *（旧种子 11 在「开局首张 +2 作用于起始玩家」修复后走向变了，换种子重扫。）
   */
  const PLUS4_VS_DRAW_TWO_SEED = 59;
  /** 种子 27：两真人房（叠加开）房主先手能出 +4，小明手里也有 +4 */
  const STACK_PLUS_FOUR_SEED = 27;
  // 心跳超时放大到 24 小时：推进时钟时不被默认 30 秒心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;

  /**
   * 建一个「房主 + 小明」两真人房间、开启叠加房规并开始对局。
   * 与「响应窗口」组的 createWindowRoom 同一构造（限流放大、心跳放大），
   * 本组只驱动真人、不推进时钟，随时钟的行为由 AI 时机那组覆盖。
   */
  function createStackingRoom(seed: number): {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    guest: FakeClient;
    hostPlayerId: string;
    guestPlayerId: string;
    hostView: MatchView;
    guestView: MatchView;
  } {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(seed),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      rateLimit: { capacity: 1000, refillPerSecond: 1000 },
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({
      type: "set_house_rules",
      houseRules: { stacking: true, sevenZero: false, jumpIn: false },
    });
    host.receive();
    guest.receive();
    host.send({ type: "start_match" });
    const hostRoom = snapshotOf(host.receive());
    const guestRoom = snapshotOf(guest.receive());
    const hostView = hostRoom.match;
    const guestView = guestRoom.match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    return {
      server,
      clock,
      host,
      guest,
      hostPlayerId: hostRoom.you.playerId,
      guestPlayerId: guestRoom.you.playerId,
      hostView,
      guestView,
    };
  }

  it("被 +2 指到的真人用 stack 接上一张 +2：累计变 4、轮到他的下一位，接受时一次摸掉 4 张", () => {
    const room = createStackingRoom(STACK_DRAW_TWO_SEED);
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } = room;
    // 种子前提：房主先手，第一张能出的牌是 +2
    expect(hostView.phase).toBe("awaiting_play");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const play = hostView.legalActions.find((action) => {
      if (action.type !== "play") {
        return false;
      }
      const card = hostView.hand.find((entry) => entry.id === action.cardId);
      return card?.kind === "draw_two";
    });
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主出不了 +2");
    }
    const plusTwo = hostView.hand.find((card) => card.id === play.cardId);
    if (plusTwo === undefined) {
      throw new Error("种子前提不成立：要出的牌不在手牌里");
    }

    host.send({ type: "play", cardId: play.cardId });
    // 叠加开启时 +2 不再让下一位直接摸牌：小明进入等待摸牌回应，累计 2
    const guestRoom = snapshotOf(guest.receive());
    const guestView = guestRoom.match;
    if (guestView === undefined) {
      throw new Error("对局中快照没有对局视图");
    }
    expect(guestView.phase).toBe("awaiting_draw_response");
    expect(guestView.currentPlayerId).toBe(guestPlayerId);
    expect(guestView.pendingDraw).toEqual({ count: 2, canChallenge: false });
    const stack = guestView.legalActions.find(
      (action) => action.type === "stack",
    );
    if (stack?.type !== "stack") {
      throw new Error("种子前提不成立：小明没有能接上的 +2");
    }
    const stackedCard = guestView.hand.find((card) => card.id === stack.cardId);
    if (stackedCard === undefined) {
      throw new Error("种子前提不成立：要叠的牌不在手牌里");
    }
    expect(snapshotOf(host.receive()).match?.pendingDraw).toEqual({
      count: 2,
      canChallenge: false,
    });

    guest.send({ type: "stack", cardId: stack.cardId });
    const guestMessages = guest.receive();
    const afterStack = snapshotOf(guestMessages);
    // 事件只有 played（带叠加标记和累计张数）：+2 落地换色，没有立即摸牌
    expect(eventsOf(guestMessages)).toEqual([
      {
        type: "played",
        playerId: guestPlayerId,
        card: stackedCard,
        stacked: true,
        drawCount: 4,
      },
    ]);
    // 累计 2 + 2 = 4，轮到小明的下一位（房主），仍在等待摸牌回应
    expect(afterStack.match?.phase).toBe("awaiting_draw_response");
    expect(afterStack.match?.currentPlayerId).toBe(hostPlayerId);
    expect(afterStack.match?.pendingDraw).toEqual({
      count: 4,
      canChallenge: false,
    });
    expect(afterStack.match?.discardTop).toEqual(stackedCard);
    expect(stackedCard.kind).toBe("draw_two");
    if (stackedCard.kind === "draw_two") {
      expect(afterStack.match?.currentColor).toBe(stackedCard.color);
    }
    expect(
      afterStack.match?.players.find((seat) => seat.playerId === guestPlayerId)
        ?.handCount,
    ).toBe(guestView.hand.length - 1);
    const hostMessages = host.receive();
    expect(eventsOf(hostMessages)).toEqual([
      {
        type: "played",
        playerId: guestPlayerId,
        card: stackedCard,
        stacked: true,
        drawCount: 4,
      },
    ]);
    expect(snapshotOf(hostMessages).match?.pendingDraw).toEqual({
      count: 4,
      canChallenge: false,
    });

    // 房主接受：一次摸掉累计的 4 张并失去回合
    host.send({ type: "accept_draw" });
    const afterAccept = snapshotOf(host.receive());
    expect(afterAccept.match?.phase).toBe("awaiting_play");
    expect(afterAccept.match?.currentPlayerId).toBe(guestPlayerId);
    expect(afterAccept.match?.pendingDraw).toBeUndefined();
    expect(
      afterAccept.match?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(hostView.hand.length - 1 + 4);
    server.close();
  });

  it("被 +2 指到的真人用 stack 接上一张 +4：先进入选颜色，选完累计 6、可质疑", () => {
    const room = createStackingRoom(PLUS4_VS_DRAW_TWO_SEED);
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } = room;
    // 种子前提：房主先手，第一张能出的牌是 +2
    const play = hostView.legalActions.find((action) => {
      if (action.type !== "play") {
        return false;
      }
      const card = hostView.hand.find((entry) => entry.id === action.cardId);
      return card?.kind === "draw_two";
    });
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主出不了 +2");
    }
    host.send({ type: "play", cardId: play.cardId });
    host.receive();
    const guestView = snapshotOf(guest.receive()).match;
    if (guestView === undefined) {
      throw new Error("对局中快照没有对局视图");
    }
    expect(guestView.phase).toBe("awaiting_draw_response");
    expect(guestView.pendingDraw).toEqual({ count: 2, canChallenge: false });
    // 种子前提：小明手里有 +4 没有 +2——顶牌是 +2，这张 +4 能接上
    expect(guestView.hand.some((card) => card.kind === "wild_draw_four")).toBe(
      true,
    );
    expect(guestView.hand.some((card) => card.kind === "draw_two")).toBe(false);
    const plusFour = guestView.hand.find(
      (card) => card.kind === "wild_draw_four",
    );
    if (plusFour === undefined) {
      throw new Error("种子前提不成立：小明手里没有 +4");
    }
    const stack = guestView.legalActions.find(
      (action) => action.type === "stack" && action.cardId === plusFour.id,
    );
    if (stack?.type !== "stack") {
      throw new Error("种子前提不成立：+4 不在合法动作里");
    }

    guest.send({ type: "stack", cardId: plusFour.id });
    const guestMessages = guest.receive();
    // 叠加 +4 不直接累计：先进入选颜色（事件带叠加标记和选色后的累计张数）
    expect(eventsOf(guestMessages)).toEqual([
      {
        type: "played",
        playerId: guestPlayerId,
        card: plusFour,
        stacked: true,
        drawCount: 6,
      },
    ]);
    const choice = snapshotOf(guestMessages);
    expect(choice.match?.phase).toBe("awaiting_choice");
    expect(choice.match?.pendingChoice).toEqual({ kind: "color" });
    expect(choice.match?.currentColor).toBe(null);
    expect(snapshotOf(host.receive()).match?.phase).toBe("awaiting_choice");

    // 小明选颜色：选完累计 2 + 4 = 6，轮到房主回应，且这张 +4 可质疑
    guest.send({ type: "choose_color", color: "blue" });
    const afterChoice = snapshotOf(guest.receive());
    expect(afterChoice.match?.phase).toBe("awaiting_draw_response");
    expect(afterChoice.match?.currentPlayerId).toBe(hostPlayerId);
    expect(afterChoice.match?.currentColor).toBe("blue");
    expect(afterChoice.match?.discardTop).toEqual(plusFour);
    expect(afterChoice.match?.pendingDraw).toEqual({
      count: 6,
      canChallenge: false,
    });
    const hostAfterChoice = snapshotOf(host.receive());
    expect(hostAfterChoice.match?.pendingDraw).toEqual({
      count: 6,
      canChallenge: true,
    });
    server.close();
  });

  it("叠加一张 +4 之后进入选颜色：选完累计 8 张，+4 可被质疑", () => {
    const room = createStackingRoom(STACK_PLUS_FOUR_SEED);
    const { server, host, guest, hostPlayerId, guestPlayerId, hostView } = room;
    // 种子前提：房主先手，第一张能出的牌是 +4
    expect(hostView.phase).toBe("awaiting_play");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const play = hostView.legalActions.find((action) => {
      if (action.type !== "play") {
        return false;
      }
      const card = hostView.hand.find((entry) => entry.id === action.cardId);
      return card?.kind === "wild_draw_four";
    });
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主出不了 +4");
    }

    host.send({ type: "play", cardId: play.cardId });
    const choiceView = snapshotOf(host.receive()).match;
    expect(choiceView?.phase).toBe("awaiting_choice");
    guest.receive();
    const hostColor = choiceView?.legalActions.find(
      (action) => action.type === "choose_color",
    );
    if (hostColor?.type !== "choose_color") {
      throw new Error("种子前提不成立：房主没有选色动作");
    }
    host.send({ type: "choose_color", color: hostColor.color });
    host.receive();
    const guestView = snapshotOf(guest.receive()).match;
    if (guestView === undefined) {
      throw new Error("对局中快照没有对局视图");
    }
    // 这张 +4 可以被质疑（房主手里没有打出去之前的颜色）
    expect(guestView.phase).toBe("awaiting_draw_response");
    expect(guestView.pendingDraw).toEqual({ count: 4, canChallenge: true });
    const stack = guestView.legalActions.find(
      (action) => action.type === "stack",
    );
    if (stack?.type !== "stack") {
      throw new Error("种子前提不成立：小明没有能接上的 +4");
    }
    const stackedFour = guestView.hand.find((card) => card.id === stack.cardId);
    if (stackedFour?.kind !== "wild_draw_four") {
      throw new Error("种子前提不成立：小明拿来叠的不是 +4");
    }

    guest.send({ type: "stack", cardId: stack.cardId });
    const guestMessages = guest.receive();
    // 叠加 +4 不直接累计：先进入选颜色（事件带叠加标记和选色后的累计张数）
    expect(eventsOf(guestMessages)).toEqual([
      {
        type: "played",
        playerId: guestPlayerId,
        card: stackedFour,
        stacked: true,
        drawCount: 8,
      },
    ]);
    const choice = snapshotOf(guestMessages);
    expect(choice.match?.phase).toBe("awaiting_choice");
    expect(choice.match?.pendingChoice).toEqual({ kind: "color" });
    expect(choice.match?.currentColor).toBe(null);
    expect(snapshotOf(host.receive()).match?.phase).toBe("awaiting_choice");

    // 小明选颜色：选完累计 4 + 4 = 8，轮到房主回应，且这张 +4 可质疑
    guest.send({ type: "choose_color", color: "blue" });
    const afterChoice = snapshotOf(guest.receive());
    expect(afterChoice.match?.phase).toBe("awaiting_draw_response");
    expect(afterChoice.match?.currentPlayerId).toBe(hostPlayerId);
    expect(afterChoice.match?.currentColor).toBe("blue");
    expect(afterChoice.match?.pendingDraw).toEqual({
      count: 8,
      canChallenge: false,
    });
    const hostAfterChoice = snapshotOf(host.receive());
    expect(hostAfterChoice.match?.pendingDraw).toEqual({
      count: 8,
      canChallenge: true,
    });
    server.close();
  });

  it("不轮到的人发 stack 被拒；等待出牌阶段发 stack 同样被拒，状态不变", () => {
    const room = createStackingRoom(STACK_DRAW_TWO_SEED);
    const { server, host, guest, hostPlayerId, hostView } = room;
    // 房主的等待出牌阶段：轮到房主，轮不到小明
    expect(hostView.phase).toBe("awaiting_play");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const hostPlay = hostView.legalActions.find((action) => {
      if (action.type !== "play") {
        return false;
      }
      const card = hostView.hand.find((entry) => entry.id === action.cardId);
      return card?.kind === "draw_two";
    });
    if (hostPlay?.type !== "play") {
      throw new Error("种子前提不成立：房主出不了 +2");
    }
    const anyCardId = hostView.hand[0]?.id ?? "red-2-1";

    // 轮不到的小明发 stack：还没轮到你
    guest.send({ type: "stack", cardId: anyCardId });
    expect(guest.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "还没轮到你",
      },
    ]);
    // 轮到的房主在等待出牌阶段发 stack：现在不能这样操作
    host.send({ type: "stack", cardId: anyCardId });
    expect(host.receive()).toEqual([
      {
        type: "error",
        code: "illegal_action",
        message: "现在不能这样操作",
      },
    ]);
    // 状态不变：房主照常打出种子前提里那张 +2，小明收到等待摸牌回应
    expect(guest.receive()).toEqual([]);
    host.send({ type: "play", cardId: hostPlay.cardId });
    const afterPlay = snapshotOf(host.receive());
    expect(afterPlay.match?.phase).toBe("awaiting_draw_response");
    expect(snapshotOf(guest.receive()).match?.pendingDraw).toBeDefined();
    server.close();
  });
});

describe("AI 时机", () => {
  /** 自动行动延迟：1.5 秒，见 rooms.ts 的 AUTO_ACTION_DELAY_MS */
  const AUTO_ACTION_DELAY_MS = 1500;
  /** AI 抓 UNO 的时间点：窗口打开后第 2 秒，见 rooms.ts 的 AI_CATCH_UNO_AT_MS */
  const AI_CATCH_UNO_AT_MS = 2_000;
  /** 响应窗口时长（有 UNO 要报）：3 秒，见 rooms.ts 的 UNO_PENDING_WINDOW_TIMEOUT_MS */
  const UNO_PENDING_WINDOW_MS = 3_000;
  // 心跳超时放大到 24 小时：推进时钟时不被默认 30 秒心跳超时打断
  const HEARTBEAT_NEVER_MS = 24 * 60 * 60 * 1000;
  /**
   * 种子 0：单人房（房主 + 1 个 AI，默认房规）用「房主发第一个合法动作」驱动，
   * AI 会在步数上限内打出倒数第二张（一次性扫描，脚本已删）。
   */
  const AI_PENULTIMATE_SEED = 0;
  /** 种子 2：单人房房主会在步数上限内打出倒数第二张（一次性扫描，脚本已删） */
  const HOST_PENULTIMATE_SEED = 2;
  /**
   * 种子 18：单人房（跳牌开）房主第一张能出的是数字牌，AI 手里有同一张面，
   * 在窗口打开后 1492 毫秒跳入（一次性扫描，脚本已删；1492 是这个种子下
   * 假随机源在 AI_JUMP_IN_MIN_DELAY_MS 到 AI_JUMP_IN_MAX_DELAY_MS 之间给出的值）。
   */
  const JUMP_IN_SEED = 18;
  const AI_JUMP_IN_DELAY_MS = 1492;

  /** 把一批消息里所有快照附带的 events 按顺序摊平 */
  function batchEventsOf(messages: ServerMessage[]): MatchEvent[] {
    return messages.flatMap((message) =>
      message.type === "room_snapshot" ? (message.events ?? []) : [],
    );
  }

  /**
   * 驱动单人房（房主 + 1 个 AI）：房主每次发自己视图里的第一个合法动作，
   * AI 靠推进 1.5 秒行动；直到 AI 打出倒数第二张的那一刻。
   * 顺带断言：报 UNO（延迟 0）跟打出的 played 事件在同一批消息里送达，
   * 不需要再推进时钟，窗口随即关闭结算。
   */
  function driveToAiPenultimate(seed: number): {
    room: SoloMatchRoom;
    aiPlayerId: string;
  } {
    const room = createSoloMatchRoom(seed, 1, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const { host, clock, hostView } = room;
    const aiPlayerId = room.aiPlayerIds[0] ?? "";
    let view = hostView;
    let guard = 0;
    while (guard < 120 && view.phase !== "finished") {
      guard += 1;
      if (view.currentPlayerId === room.hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("种子前提不成立：轮到房主但没有合法动作");
        }
        sendActionMessage(host, action);
        const next = snapshotOf(host.receive()).match;
        if (next === undefined) {
          throw new Error("对局中快照没有对局视图");
        }
        view = next;
        continue;
      }
      const aiHandBefore = view.players.find(
        (seat) => seat.playerId === aiPlayerId,
      )?.handCount;
      clock.advance(AUTO_ACTION_DELAY_MS);
      const messages = host.receive();
      const events = batchEventsOf(messages);
      const playedPenultimate =
        aiHandBefore === 2 &&
        events.some(
          (event) => event.type === "played" && event.playerId === aiPlayerId,
        );
      if (playedPenultimate) {
        // 同一批里就有 uno_called：报 UNO 是立刻提交的
        expect(events).toContainEqual({
          type: "uno_called",
          playerId: aiPlayerId,
        });
        const lastView = snapshotOf(messages).match;
        // 窗口已关闭结算（轮到谁取决于这张牌的效果，不在这里写死）
        expect(lastView?.phase).toBe("awaiting_play");
        expect(lastView?.responseWindow).toBeUndefined();
        expect(
          lastView?.players.find((seat) => seat.playerId === aiPlayerId)
            ?.handCount,
        ).toBe(1);
        return { room, aiPlayerId };
      }
      const next = snapshotOf(messages).match;
      if (next === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = next;
    }
    throw new Error("种子前提不成立：AI 没有在步数上限内打出倒数第二张");
  }

  /**
   * 驱动单人房（房主 + 1 个 AI）：直到房主打出手牌倒数第二张、开出响应
   * 窗口的那一刻（房主没有报）。返回时窗口开着，抓 UNO 的定时器在跑。
   */
  function driveToHostPenultimate(seed: number): {
    room: SoloMatchRoom;
    aiPlayerId: string;
    playedCard: Card;
  } {
    const room = createSoloMatchRoom(seed, 1, {
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
    });
    const { host, clock, hostView } = room;
    const aiPlayerId = room.aiPlayerIds[0] ?? "";
    let view = hostView;
    let guard = 0;
    while (guard < 120 && view.phase !== "finished") {
      guard += 1;
      if (view.currentPlayerId === room.hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("种子前提不成立：轮到房主但没有合法动作");
        }
        if (
          (action.type === "play" || action.type === "play_drawn") &&
          view.hand.length === 2
        ) {
          const playedCard = view.hand.find(
            (card) => card.id === action.cardId,
          );
          if (playedCard === undefined) {
            throw new Error("种子前提不成立：要出的牌不在手牌里");
          }
          sendActionMessage(host, action);
          const windowView = snapshotOf(host.receive()).match;
          // 响应窗口开着：出牌者是房主、没报过、有 UNO 要报
          expect(windowView?.phase).toBe("response_window");
          expect(windowView?.responseWindow).toEqual({
            playerId: room.hostPlayerId,
            unoCalled: false,
            jumpIn: false,
            unoPending: true,
          });
          return { room, aiPlayerId, playedCard };
        }
        sendActionMessage(host, action);
        const next = snapshotOf(host.receive()).match;
        if (next === undefined) {
          throw new Error("对局中快照没有对局视图");
        }
        view = next;
        continue;
      }
      clock.advance(AUTO_ACTION_DELAY_MS);
      const next = snapshotOf(host.receive()).match;
      if (next === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = next;
    }
    throw new Error("种子前提不成立：房主没有在步数上限内打出倒数第二张");
  }

  /** 建一个「房主 + 1 个 AI、跳牌开」的单人房并开始对局 */
  function createJumpInSoloRoom(seed: number): {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    hostPlayerId: string;
    aiPlayerId: string;
    hostView: MatchView;
  } {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(seed),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      rateLimit: { capacity: 1000, refillPerSecond: 1000 },
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    snapshotOf(host.receive());
    host.receive();
    host.send({ type: "add_ai" });
    const aiPlayerId = snapshotOf(host.receive()).seats[1]?.playerId ?? "";
    host.send({
      type: "set_house_rules",
      houseRules: { stacking: false, sevenZero: false, jumpIn: true },
    });
    host.receive();
    host.send({ type: "start_match" });
    const hostView = snapshotOf(host.receive()).match;
    if (hostView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    return {
      server,
      clock,
      host,
      hostPlayerId: hostView.players.find((seat) => !seat.isAi)?.playerId ?? "",
      aiPlayerId,
      hostView,
    };
  }

  it("AI 打出倒数第二张：报 UNO 不用再推进时钟，跟打出在同一批消息里送达", () => {
    const { room, aiPlayerId } = driveToAiPenultimate(AI_PENULTIMATE_SEED);
    // 之后再推进 1.5 秒：没有第二次 uno_called，也没有错误消息
    room.clock.advance(AUTO_ACTION_DELAY_MS);
    const later = room.host.receive();
    expect(
      batchEventsOf(later).filter(
        (event) => event.type === "uno_called" && event.playerId === aiPlayerId,
      ),
    ).toEqual([]);
    expect(later.filter((message) => message.type === "error")).toEqual([]);
    room.server.close();
  });

  it("真人打出倒数第二张没报：窗口的第 2 秒 AI 抓 UNO，真人罚摸 2 张", () => {
    const { room, aiPlayerId } = driveToHostPenultimate(HOST_PENULTIMATE_SEED);
    const { clock, host, hostPlayerId } = room;

    // 第 2 秒之前没有任何变化（抓 UNO 的定时器在窗口打开后第 2000 毫秒）
    clock.advance(AI_CATCH_UNO_AT_MS - 1);
    expect(host.receive()).toEqual([]);

    clock.advance(1);
    const messages = host.receive();
    const events = batchEventsOf(messages);
    expect(events).toContainEqual({
      type: "uno_caught",
      playerId: hostPlayerId,
      byPlayerId: aiPlayerId,
    });
    expect(events).toContainEqual({
      type: "drew",
      playerId: hostPlayerId,
      count: 2,
    });
    const finalView = snapshotOf(messages).match;
    expect(finalView?.responseWindow).toBeUndefined();
    expect(
      finalView?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(3);
    room.server.close();
  });

  it("真人在 2 秒之内报了 UNO：AI 不抓，没有罚摸", () => {
    const { room } = driveToHostPenultimate(HOST_PENULTIMATE_SEED);
    const { clock, host, hostPlayerId } = room;

    host.send({ type: "call_uno" });
    const messages = host.receive();
    expect(eventsOf(messages)).toContainEqual({
      type: "uno_called",
      playerId: hostPlayerId,
    });
    const afterCall = snapshotOf(messages).match;
    expect(afterCall?.responseWindow).toBeUndefined();
    expect(
      afterCall?.players.find((seat) => seat.playerId === hostPlayerId)
        ?.handCount,
    ).toBe(1);

    // 推进过抓 UNO 的第 2 秒和窗口本来的 3 秒：没有任何 uno_caught，
    // 房主也没被罚摸（轮到谁之后有没有动静取决于这张牌的效果，不写死）
    clock.advance(UNO_PENDING_WINDOW_MS * 2);
    const later = host.receive();
    expect(
      batchEventsOf(later).filter((event) => event.type === "uno_caught"),
    ).toEqual([]);
    for (const message of later) {
      if (message.type === "room_snapshot") {
        expect(
          message.room.match?.players.find(
            (seat) => seat.playerId === hostPlayerId,
          )?.handCount,
        ).toBe(1);
      }
    }
    room.server.close();
  });

  it("AI 跳牌：固定种子下恰好在注入随机源给出的时刻跳入", () => {
    const room = createJumpInSoloRoom(JUMP_IN_SEED);
    const { clock, host, aiPlayerId, hostPlayerId, hostView } = room;
    // 种子前提：房主先手，第一张能出的牌是数字牌
    expect(hostView.phase).toBe("awaiting_play");
    expect(hostView.currentPlayerId).toBe(hostPlayerId);
    const play = hostView.legalActions.find((action) => {
      if (action.type !== "play") {
        return false;
      }
      const card = hostView.hand.find((entry) => entry.id === action.cardId);
      return card?.kind === "number";
    });
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主出不了数字牌");
    }
    const playedCard = hostView.hand.find((card) => card.id === play.cardId);
    if (playedCard === undefined) {
      throw new Error("种子前提不成立：要出的牌不在手牌里");
    }

    host.send({ type: "play", cardId: play.cardId });
    const windowView = snapshotOf(host.receive()).match;
    // 跳牌窗口开着：出牌者是房主，没有 UNO 要报
    expect(windowView?.phase).toBe("response_window");
    expect(windowView?.responseWindow).toEqual({
      playerId: hostPlayerId,
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    });

    // 延迟是注入随机源给出的固定值：前一毫秒没有任何变化
    clock.advance(AI_JUMP_IN_DELAY_MS - 1);
    expect(host.receive()).toEqual([]);

    clock.advance(1);
    const messages = host.receive();
    const events = batchEventsOf(messages);
    expect(events).toHaveLength(1);
    const jump = events[0];
    if (jump?.type !== "played") {
      throw new Error("AI 跳入时没有 played 事件");
    }
    expect(jump.playerId).toBe(aiPlayerId);
    // 跳入的是同一张面（另一张拷贝）：数字牌同色同数字
    expect(jump.card.kind).toBe(playedCard.kind);
    if (jump.card.kind === "number" && playedCard.kind === "number") {
      expect(jump.card.color).toBe(playedCard.color);
      expect(jump.card.value).toBe(playedCard.value);
    }
    expect(jump.card.id).not.toBe(playedCard.id);
    // 窗口为跳入者重开，顶牌换成跳入的那张
    const afterJump = snapshotOf(messages).match;
    expect(afterJump?.phase).toBe("response_window");
    expect(afterJump?.responseWindow).toEqual({
      playerId: aiPlayerId,
      unoCalled: false,
      jumpIn: true,
      unoPending: false,
    });
    expect(afterJump?.discardTop.id).toBe(jump.card.id);

    // 旧窗口（原 2 秒）的定时器已被取消：推进到原到期点没有任何动静
    clock.advance(AI_JUMP_IN_DELAY_MS - 1);
    expect(host.receive()).toEqual([]);
    room.server.close();
  });

  /**
   * 种子 35：「房主 + 小明 + AI、跳牌开」的房，双方轮流发第一个合法动作、
   * AI 靠推进时钟行动，会开出符合条件的响应窗口：出牌者是小明、房主在
   * 窗口里没有跳牌可出（报 UNO 后他的策略没事可做）、且开窗后 999 毫秒内
   * 没有任何动作——说明 AI 若能跳，首排跳牌延迟不小于 1000 毫秒，
   * 出牌者在第 1000 毫秒报 UNO 能抢先触发窗口里的定时器重排。
   */
  const JUMP_RESCHEDULE_SEED = 35;

  /** 建一个「房主 + 小明 + AI、跳牌开」的房间并开始对局 */
  function createJumpInMatchRoom(seed: number): {
    server: TestServer;
    clock: FakeClock;
    host: FakeClient;
    guest: FakeClient;
    hostPlayerId: string;
    guestPlayerId: string;
    aiPlayerId: string;
    hostView: MatchView;
    guestView: MatchView;
  } {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(seed),
      heartbeatTimeoutMs: HEARTBEAT_NEVER_MS,
      rateLimit: { capacity: 1000, refillPerSecond: 1000 },
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    host.receive();
    const guest = server.connect();
    guest.send({ type: "join_room", roomCode, nickname: "小明" });
    guest.receive();
    host.receive();
    host.send({ type: "add_ai" });
    const aiPlayerId = snapshotOf(host.receive()).seats[2]?.playerId ?? "";
    host.send({
      type: "set_house_rules",
      houseRules: { stacking: false, sevenZero: false, jumpIn: true },
    });
    host.receive();
    guest.receive();
    host.send({ type: "start_match" });
    const openingRoom = snapshotOf(host.receive());
    const guestView = snapshotOf(guest.receive()).match;
    const hostView = openingRoom.match;
    if (hostView === undefined || guestView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    return {
      server,
      clock,
      host,
      guest,
      hostPlayerId: openingRoom.you.playerId,
      guestPlayerId:
        openingRoom.seats.find(
          (seat) => !seat.isAi && seat.playerId !== openingRoom.you.playerId,
        )?.playerId ?? "",
      aiPlayerId,
      hostView,
      guestView,
    };
  }

  /**
   * 驱动到「出牌者是小明、有 UNO 要报、房主无跳牌可出」的响应窗口，
   * 并确认开窗后 999 毫秒内没有任何动作（AI 若能跳，首排延迟 >= 1000 毫秒）。
   */
  function driveToGuestPendingWindow(seed: number): {
    room: ReturnType<typeof createJumpInMatchRoom>;
    windowOpenedAt: number;
  } {
    const room = createJumpInMatchRoom(seed);
    const { host, guest, hostPlayerId, guestPlayerId, aiPlayerId } = room;
    let hostView = room.hostView;
    let guestView = room.guestView;
    let guard = 0;
    while (hostView.phase !== "finished" && guard < 300) {
      guard += 1;
      if (hostView.phase === "response_window") {
        const win = hostView.responseWindow;
        if (
          win !== undefined &&
          win.unoPending &&
          !win.unoCalled &&
          win.playerId === guestPlayerId &&
          hostView.legalActions.every((action) => action.type !== "play")
        ) {
          // 开窗后 999 毫秒内没有任何动作：AI 的窗口定时器首排延迟 >= 1000
          room.clock.advance(999);
          if (guest.receive().length > 0 || host.receive().length > 0) {
            break;
          }
          return { room, windowOpenedAt: room.clock.now() - 999 };
        }
        const actorIsHost = hostView.currentPlayerId === hostPlayerId;
        const actorView = actorIsHost ? hostView : guestView;
        const action = actorView.legalActions[0];
        if (action !== undefined) {
          sendActionMessage(actorIsHost ? host : guest, action);
          hostView = snapshotOf(host.receive()).match ?? hostView;
          guestView = snapshotOf(guest.receive()).match ?? guestView;
          continue;
        }
        // 窗口里谁都没有动作：推进时钟让窗口到期
        room.clock.advance(3000);
        hostView = snapshotOf(host.receive()).match ?? hostView;
        guestView = snapshotOf(guest.receive()).match ?? guestView;
        continue;
      }
      if (hostView.currentPlayerId === aiPlayerId) {
        room.clock.advance(AUTO_ACTION_DELAY_MS);
        hostView = snapshotOf(host.receive()).match ?? hostView;
        guestView = snapshotOf(guest.receive()).match ?? guestView;
        continue;
      }
      const actorIsHost = hostView.currentPlayerId === hostPlayerId;
      const actorView = actorIsHost ? hostView : guestView;
      const action = actorView.legalActions[0];
      if (action === undefined) {
        throw new Error("轮到真人但没有合法动作");
      }
      sendActionMessage(actorIsHost ? host : guest, action);
      hostView = snapshotOf(host.receive()).match ?? hostView;
      guestView = snapshotOf(guest.receive()).match ?? guestView;
    }
    throw new Error("种子前提不成立：没有驱动到符合条件的响应窗口");
  }

  it("窗口里报 UNO 触发重排：AI 的跳牌仍按开窗时刻起算，不从重排时刻重新起算", () => {
    const { room, windowOpenedAt } =
      driveToGuestPendingWindow(JUMP_RESCHEDULE_SEED);
    const { server, clock, guest, aiPlayerId, guestPlayerId } = room;

    // 出牌者在开窗后 1000 毫秒报 UNO：跳牌房规开着，窗口保持打开，
    // 窗口里的自动行动定时器（AI 的跳牌）随这次状态变化重排
    clock.advance(windowOpenedAt + 1000 - clock.now());
    guest.send({ type: "call_uno" });
    expect(eventsOf(guest.receive())).toEqual([
      { type: "uno_called", playerId: guestPlayerId },
    ]);

    // AI 的跳牌目标时刻仍按开窗那一刻起算：报 UNO 后 600 毫秒内（也就是
    // 开窗后 1599 毫秒前）跳入；从重排时刻重新起算会推迟到 1600 毫秒之后
    clock.advance(599);
    const messages = guest.receive();
    const jump = batchEventsOf(messages).find(
      (event) => event.type === "played" && event.playerId === aiPlayerId,
    );
    if (jump?.type !== "played") {
      throw new Error("重排后 AI 没有在开窗后 1599 毫秒内跳入");
    }
    // 跳入后窗口为 AI 重新打开
    expect(snapshotOf(messages).match?.responseWindow?.playerId).toBe(
      aiPlayerId,
    );
    server.close();
  });
});
