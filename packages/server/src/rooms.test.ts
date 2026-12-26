import { describe, expect, it } from "vitest";
import type { RoomSnapshot, ServerMessage } from "@uno/shared";
import {
  createFakeClock,
  createFakeRandomSource,
  createTestServer,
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

function snapshotOf(messages: ServerMessage[]): RoomSnapshot {
  const found = messages.find((message) => message.type === "room_snapshot");
  if (found === undefined || found.type !== "room_snapshot") {
    throw new Error("没有收到房间快照");
  }
  return found.room;
}

function credentialOf(messages: ServerMessage[]): string {
  const found = messages.find((message) => message.type === "room_joined");
  if (found === undefined || found.type !== "room_joined") {
    throw new Error("没有收到重连凭据");
  }
  return found.credential;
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
});
