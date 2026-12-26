import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
  type RoomSnapshot,
} from "./protocol.js";

// 手写的大厅快照基准样例：合法字段的形状从这里派生
const validRoom: Record<string, unknown> = {
  roomCode: "AB2D",
  state: "lobby",
  hostPlayerId: "p1",
  seats: [
    {
      playerId: "p1",
      nickname: "阿明",
      isAi: false,
      connected: false,
      takeover: false,
    },
  ],
  houseRules: { stacking: false, sevenZero: false, jumpIn: false },
  you: { playerId: "p1" },
};

describe("编码", () => {
  it("心跳编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "heartbeat" })).toBe(
      '{"type":"heartbeat"}',
    );
  });

  it("心跳回应编码为 JSON 文本", () => {
    expect(encodeServerMessage({ type: "heartbeat_ack" })).toBe(
      '{"type":"heartbeat_ack"}',
    );
  });

  it("错误编码为带代码和中文说明的 JSON 文本", () => {
    expect(
      encodeServerMessage({
        type: "error",
        code: ERROR_CODES.RATE_LIMITED,
        message: "发送过快",
      }),
    ).toBe('{"type":"error","code":"rate_limited","message":"发送过快"}');
  });

  it("不带昵称的建房消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "create_room" })).toBe(
      '{"type":"create_room"}',
    );
  });

  it("带昵称的建房消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "create_room", nickname: "阿明" })).toBe(
      '{"type":"create_room","nickname":"阿明"}',
    );
  });

  it("加入房间消息编码为 JSON 文本", () => {
    expect(
      encodeClientMessage({
        type: "join_room",
        roomCode: "AB2D",
        nickname: "小明",
      }),
    ).toBe('{"type":"join_room","roomCode":"AB2D","nickname":"小明"}');
  });

  it("离开房间消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "leave_room" })).toBe(
      '{"type":"leave_room"}',
    );
  });

  it("移除座位消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "remove_seat", playerId: "p3" })).toBe(
      '{"type":"remove_seat","playerId":"p3"}',
    );
  });

  it("添加 AI 消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "add_ai" })).toBe('{"type":"add_ai"}');
  });

  it("开始对局消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "start_match" })).toBe(
      '{"type":"start_match"}',
    );
  });

  it("出牌消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "play", cardId: "red-5-1" })).toBe(
      '{"type":"play","cardId":"red-5-1"}',
    );
  });

  it("摸牌消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "draw" })).toBe('{"type":"draw"}');
  });

  it("出刚摸到的牌消息编码为 JSON 文本", () => {
    expect(
      encodeClientMessage({ type: "play_drawn", cardId: "blue-5-2" }),
    ).toBe('{"type":"play_drawn","cardId":"blue-5-2"}');
  });

  it("放弃出刚摸到的牌消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "keep_drawn" })).toBe(
      '{"type":"keep_drawn"}',
    );
  });

  it("再来一局消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "rematch" })).toBe('{"type":"rematch"}');
  });

  it.each(["red", "yellow", "green", "blue"] as const)(
    "选颜色消息（%s）编码为 JSON 文本",
    (color) => {
      expect(encodeClientMessage({ type: "choose_color", color })).toBe(
        `{"type":"choose_color","color":"${color}"}`,
      );
    },
  );

  it("接受摸牌消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "accept_draw" })).toBe(
      '{"type":"accept_draw"}',
    );
  });

  it("质疑消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "challenge" })).toBe(
      '{"type":"challenge"}',
    );
  });

  it("报 UNO 消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "call_uno" })).toBe(
      '{"type":"call_uno"}',
    );
  });

  it("抓 UNO 消息编码为 JSON 文本", () => {
    expect(
      encodeClientMessage({ type: "catch_uno", targetPlayerId: "p2" }),
    ).toBe('{"type":"catch_uno","targetPlayerId":"p2"}');
  });

  it("选换牌对象消息编码为 JSON 文本", () => {
    expect(
      encodeClientMessage({ type: "choose_swap_target", targetPlayerId: "p3" }),
    ).toBe('{"type":"choose_swap_target","targetPlayerId":"p3"}');
  });

  it("叠加消息编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "stack", cardId: "red-2-1" })).toBe(
      '{"type":"stack","cardId":"red-2-1"}',
    );
  });

  it("重连消息编码为 JSON 文本", () => {
    expect(
      encodeClientMessage({ type: "reconnect", credential: "c0ffee" }),
    ).toBe('{"type":"reconnect","credential":"c0ffee"}');
  });

  it("带对局事件的快照编码为 JSON 文本", () => {
    const room: RoomSnapshot = {
      roomCode: "AB2D",
      state: "match",
      hostPlayerId: "p1",
      seats: [
        {
          playerId: "p1",
          nickname: "阿明",
          isAi: false,
          connected: true,
          takeover: true,
        },
      ],
      houseRules: { stacking: false, sevenZero: false, jumpIn: false },
      you: { playerId: "p1" },
    };
    expect(
      encodeServerMessage({
        type: "room_snapshot",
        room,
        events: [
          {
            type: "played",
            playerId: "p1",
            card: { id: "red-5-1", kind: "number", color: "red", value: 5 },
          },
          { type: "drew", playerId: "p2", count: 1 },
        ],
      }),
    ).toBe(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"match","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":true,"takeover":true}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"events":[{"type":"played","playerId":"p1","card":{"id":"red-5-1","kind":"number","color":"red","value":5}},{"type":"drew","playerId":"p2","count":1}]}',
    );
  });

  it("被移出消息编码为 JSON 文本", () => {
    expect(encodeServerMessage({ type: "kicked", reason: "removed" })).toBe(
      '{"type":"kicked","reason":"removed"}',
    );
    expect(encodeServerMessage({ type: "kicked", reason: "replaced" })).toBe(
      '{"type":"kicked","reason":"replaced"}',
    );
  });

  it("建房或加入成功消息编码为 JSON 文本", () => {
    expect(
      encodeServerMessage({ type: "room_joined", credential: "c0ffee" }),
    ).toBe('{"type":"room_joined","credential":"c0ffee"}');
  });

  it("房间快照编码为 JSON 文本", () => {
    const room: RoomSnapshot = {
      roomCode: "AB2D",
      state: "lobby",
      hostPlayerId: "p1",
      seats: [
        {
          playerId: "p1",
          nickname: "阿明",
          isAi: false,
          connected: false,
          takeover: false,
        },
      ],
      houseRules: { stacking: false, sevenZero: false, jumpIn: false },
      you: { playerId: "p1" },
    };
    expect(encodeServerMessage({ type: "room_snapshot", room })).toBe(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":false,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}}',
    );
  });
});

describe("解码客户端消息", () => {
  it("合法心跳解码成功", () => {
    expect(decodeClientMessage('{"type":"heartbeat"}')).toEqual({
      ok: true,
      message: { type: "heartbeat" },
    });
  });

  it.each([
    ["不是 JSON", "hello"],
    ["JSON 但不是对象", "42"],
    ["JSON 是数组", '["heartbeat"]'],
    ["JSON 是 null", "null"],
    ["缺少 type 字段", "{}"],
    ["type 不是字符串", '{"type":42}'],
    ["type 未知", '{"type":"nope"}'],
    ["心跳缺 type", '{"message":"heartbeat"}'],
  ])("非法输入（%s）返回失败且不抛异常", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  // type 是原型成员名时不能查到 Object.prototype 上的成员，更不能把查到的东西
  // 当解析器调用：这里曾经会让 constructor / toString 「解码成功」或直接抛异常
  it.each([
    ["type 是 __proto__", '{"type":"__proto__"}'],
    ["type 是 constructor", '{"type":"constructor"}'],
    ["type 是 toString", '{"type":"toString"}'],
    ["type 是 valueOf", '{"type":"valueOf"}'],
    ["type 是 hasOwnProperty", '{"type":"hasOwnProperty"}'],
  ])("type 为原型成员名（%s）返回失败且不抛异常", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("不带昵称的建房消息解码成功", () => {
    expect(decodeClientMessage('{"type":"create_room"}')).toEqual({
      ok: true,
      message: { type: "create_room" },
    });
  });

  it("带昵称的建房消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage('{"type":"create_room","nickname":"阿明","extra":1}'),
    ).toEqual({
      ok: true,
      message: { type: "create_room", nickname: "阿明" },
    });
  });

  it("加入房间消息解码成功，房间码保留原文（归一化是服务器的事）", () => {
    expect(
      decodeClientMessage('{"type":"join_room","roomCode":" ab2d "}'),
    ).toEqual({
      ok: true,
      message: { type: "join_room", roomCode: " ab2d " },
    });
  });

  it("带昵称的加入房间消息解码成功", () => {
    expect(
      decodeClientMessage(
        '{"type":"join_room","roomCode":"AB2D","nickname":"小明"}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "join_room", roomCode: "AB2D", nickname: "小明" },
    });
  });

  it.each([
    ["建房昵称是数字", '{"type":"create_room","nickname":42}'],
    ["建房昵称是 null", '{"type":"create_room","nickname":null}'],
    ["建房昵称是对象", '{"type":"create_room","nickname":{"x":1}}'],
    ["加入缺房间码", '{"type":"join_room"}'],
    ["加入房间码是数字", '{"type":"join_room","roomCode":42}'],
    ["加入房间码是 null", '{"type":"join_room","roomCode":null}'],
    [
      "加入昵称是布尔",
      '{"type":"join_room","roomCode":"AB2D","nickname":true}',
    ],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("离开房间消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"leave_room","extra":1}')).toEqual({
      ok: true,
      message: { type: "leave_room" },
    });
  });

  it("移除座位消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage('{"type":"remove_seat","playerId":"p3","extra":1}'),
    ).toEqual({
      ok: true,
      message: { type: "remove_seat", playerId: "p3" },
    });
  });

  it.each([
    ["移除座位缺 playerId", '{"type":"remove_seat"}'],
    ["移除座位 playerId 是数字", '{"type":"remove_seat","playerId":42}'],
    ["移除座位 playerId 是 null", '{"type":"remove_seat","playerId":null}'],
    ["移除座位 playerId 是对象", '{"type":"remove_seat","playerId":{"x":1}}'],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("添加 AI 消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"add_ai","extra":1}')).toEqual({
      ok: true,
      message: { type: "add_ai" },
    });
  });

  it("开始对局消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"start_match","extra":1}')).toEqual({
      ok: true,
      message: { type: "start_match" },
    });
  });

  it("出牌消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage('{"type":"play","cardId":"red-5-1","extra":1}'),
    ).toEqual({ ok: true, message: { type: "play", cardId: "red-5-1" } });
  });

  it("摸牌消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"draw","extra":1}')).toEqual({
      ok: true,
      message: { type: "draw" },
    });
  });

  it("出刚摸到的牌消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage(
        '{"type":"play_drawn","cardId":"blue-5-2","extra":1}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "play_drawn", cardId: "blue-5-2" },
    });
  });

  it("放弃出刚摸到的牌消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"keep_drawn","extra":1}')).toEqual({
      ok: true,
      message: { type: "keep_drawn" },
    });
  });

  it.each(["red", "yellow", "green", "blue"] as const)(
    "选颜色消息（%s）解码成功，多余字段忽略",
    (color) => {
      expect(
        decodeClientMessage(
          `{"type":"choose_color","color":"${color}","extra":1}`,
        ),
      ).toEqual({ ok: true, message: { type: "choose_color", color } });
    },
  );

  it.each([
    ["选颜色缺 color", '{"type":"choose_color"}'],
    ["选颜色 color 是数字", '{"type":"choose_color","color":42}'],
    ["选颜色 color 是 null", '{"type":"choose_color","color":null}'],
    ["选颜色 color 未知", '{"type":"choose_color","color":"purple"}'],
    ["选颜色 color 是对象", '{"type":"choose_color","color":{"a":1}}'],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("接受摸牌消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"accept_draw","extra":1}')).toEqual({
      ok: true,
      message: { type: "accept_draw" },
    });
  });

  it("质疑消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"challenge","extra":1}')).toEqual({
      ok: true,
      message: { type: "challenge" },
    });
  });

  it.each([
    ["质疑 type 拼错", '{"type":"challenges"}'],
    ["质疑 type 是数字", '{"type":42}'],
    ["质疑不是对象", '"challenge"'],
  ])("质疑非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("报 UNO 消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"call_uno","extra":1}')).toEqual({
      ok: true,
      message: { type: "call_uno" },
    });
  });

  it("抓 UNO 消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage(
        '{"type":"catch_uno","targetPlayerId":"p2","extra":1}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "catch_uno", targetPlayerId: "p2" },
    });
  });

  it.each([
    ["抓 UNO 缺 targetPlayerId", '{"type":"catch_uno"}'],
    [
      "抓 UNO targetPlayerId 是数字",
      '{"type":"catch_uno","targetPlayerId":42}',
    ],
    [
      "抓 UNO targetPlayerId 是 null",
      '{"type":"catch_uno","targetPlayerId":null}',
    ],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("选换牌对象消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage(
        '{"type":"choose_swap_target","targetPlayerId":"p3","extra":1}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "choose_swap_target", targetPlayerId: "p3" },
    });
  });

  it.each([
    ["选换牌对象缺 targetPlayerId", '{"type":"choose_swap_target"}'],
    [
      "选换牌对象 targetPlayerId 是数字",
      '{"type":"choose_swap_target","targetPlayerId":42}',
    ],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("叠加消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage('{"type":"stack","cardId":"red-2-1","extra":1}'),
    ).toEqual({
      ok: true,
      message: { type: "stack", cardId: "red-2-1" },
    });
  });

  it.each([
    ["叠加缺 cardId", '{"type":"stack"}'],
    ["叠加 cardId 是数字", '{"type":"stack","cardId":42}'],
    ["叠加 cardId 是 null", '{"type":"stack","cardId":null}'],
  ])("叠加非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("再来一局消息解码成功，多余字段忽略", () => {
    expect(decodeClientMessage('{"type":"rematch","extra":1}')).toEqual({
      ok: true,
      message: { type: "rematch" },
    });
  });

  it.each([
    ["再来一局 type 拼错", '{"type":"remach"}'],
    ["再来一局 type 是数字", '{"type":42}'],
    ["再来一局不是对象", '"rematch"'],
  ])("再来一局非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it.each([
    ["出牌缺 cardId", '{"type":"play"}'],
    ["出牌 cardId 是数字", '{"type":"play","cardId":42}'],
    ["出牌 cardId 是 null", '{"type":"play","cardId":null}'],
    ["出刚摸到的牌缺 cardId", '{"type":"play_drawn"}'],
    ["出刚摸到的牌 cardId 是数字", '{"type":"play_drawn","cardId":42}'],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });

  it("重连消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage(
        '{"type":"reconnect","credential":"c0ffee","extra":1}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "reconnect", credential: "c0ffee" },
    });
  });

  it.each([
    ["重连缺凭据", '{"type":"reconnect"}'],
    ["重连凭据为空", '{"type":"reconnect","credential":""}'],
    ["重连凭据是数字", '{"type":"reconnect","credential":42}'],
    ["重连凭据是 null", '{"type":"reconnect","credential":null}'],
  ])("重连非法输入（%s）返回失败", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });
});

describe("解码服务器消息", () => {
  it("合法心跳回应解码成功", () => {
    expect(decodeServerMessage('{"type":"heartbeat_ack"}')).toEqual({
      ok: true,
      message: { type: "heartbeat_ack" },
    });
  });

  it("合法错误解码成功", () => {
    expect(
      decodeServerMessage(
        '{"type":"error","code":"rate_limited","message":"发送过快","extra":1}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "error", code: "rate_limited", message: "发送过快" },
    });
  });

  it.each([
    ["不是 JSON", "x"],
    ["type 未知", '{"type":"heartbeat"}'],
    ["错误缺 code", '{"type":"error","message":"x"}'],
    ["错误 code 为空字符串", '{"type":"error","code":"","message":"x"}'],
    ["错误 code 不是字符串", '{"type":"error","code":1,"message":"x"}'],
    ["错误缺 message", '{"type":"error","code":"rate_limited"}'],
    [
      "错误 message 不是字符串",
      '{"type":"error","code":"rate_limited","message":2}',
    ],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeServerMessage(text)).toEqual({ ok: false });
  });

  // 同客户端方向：type 为原型成员名不能查到 Object.prototype 上的成员
  it.each([
    ["type 是 __proto__", '{"type":"__proto__"}'],
    ["type 是 constructor", '{"type":"constructor"}'],
    ["type 是 toString", '{"type":"toString"}'],
    ["type 是 valueOf", '{"type":"valueOf"}'],
    ["type 是 hasOwnProperty", '{"type":"hasOwnProperty"}'],
  ])("type 为原型成员名（%s）返回失败且不抛异常", (_name, text) => {
    expect(decodeServerMessage(text)).toEqual({ ok: false });
  });

  it("建房或加入成功消息解码成功，多余字段忽略", () => {
    expect(
      decodeServerMessage(
        '{"type":"room_joined","credential":"c0ffee","extra":1}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "room_joined", credential: "c0ffee" },
    });
  });

  it("大厅快照解码成功，多余字段忽略", () => {
    expect(
      decodeServerMessage(
        '{"type":"room_snapshot","extra":9,"room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":false,"takeover":false},{"playerId":"p2","nickname":"小明","isAi":true,"connected":true,"takeover":false,"extra":1}],"houseRules":{"stacking":true,"sevenZero":false,"jumpIn":true},"you":{"playerId":"p2"},"extra":8}}',
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "room_snapshot",
        room: {
          roomCode: "AB2D",
          state: "lobby",
          hostPlayerId: "p1",
          seats: [
            {
              playerId: "p1",
              nickname: "阿明",
              isAi: false,
              connected: false,
              takeover: false,
            },
            {
              playerId: "p2",
              nickname: "小明",
              isAi: true,
              connected: true,
              takeover: false,
            },
          ],
          houseRules: { stacking: true, sevenZero: false, jumpIn: true },
          you: { playerId: "p2" },
        },
      },
    });
  });

  it("快照带对局视图时解码成功：match 只要求非空对象，未知字段原样放行", () => {
    const room = {
      ...validRoom,
      state: "match",
      match: {
        phase: "awaiting_play",
        currentPlayerId: "p1",
        direction: "forward",
        currentColor: "red",
        discardTop: { id: "red-5-1", kind: "number", color: "red", value: 5 },
        drawPileCount: 94,
        hand: [],
        players: [],
        // 规则线之后新加的字段，协议层不校验、原样保留
        someFutureField: { nested: true },
      },
    };
    expect(
      decodeServerMessage(JSON.stringify({ type: "room_snapshot", room })),
    ).toEqual({
      ok: true,
      message: { type: "room_snapshot", room },
    });
  });

  it("快照不带对局视图时解码成功，match 为 undefined", () => {
    expect(
      decodeServerMessage(
        JSON.stringify({ type: "room_snapshot", room: validRoom }),
      ),
    ).toEqual({
      ok: true,
      message: { type: "room_snapshot", room: { ...validRoom } },
    });
  });

  it.each([
    ["match 是数组", []],
    ["match 是空对象", {}],
    ["match 是 null", null],
    ["match 是数字", 42],
    ["match 是字符串", "nope"],
  ])("非法快照（%s）返回失败", (_name, match) => {
    const room = { ...validRoom, state: "match", match };
    expect(
      decodeServerMessage(JSON.stringify({ type: "room_snapshot", room })),
    ).toEqual({ ok: false });
  });

  it("快照带事件列表时解码成功：事件是数组即放行，内容不逐项校验", () => {
    const room = { ...validRoom, state: "match" };
    const events = [
      {
        type: "played",
        playerId: "p1",
        card: { id: "red-5-1", kind: "number", color: "red", value: 5 },
      },
      { type: "drew", playerId: "p2", count: 1 },
      // 规则线之后还会增加事件类型：未知形状也原样放行
      { type: "some_future_event", payload: { nested: true } },
    ];
    expect(
      decodeServerMessage(
        JSON.stringify({ type: "room_snapshot", room, events }),
      ),
    ).toEqual({
      ok: true,
      message: { type: "room_snapshot", room, events },
    });
  });

  it("快照带空事件列表时解码成功", () => {
    const room = { ...validRoom, state: "match" };
    expect(
      decodeServerMessage(
        JSON.stringify({ type: "room_snapshot", room, events: [] }),
      ),
    ).toEqual({
      ok: true,
      message: { type: "room_snapshot", room, events: [] },
    });
  });

  it.each([
    ["events 是对象", { type: "played" }],
    ["events 是 null", null],
    ["events 是数字", 42],
    ["events 是字符串", "nope"],
  ])("非法快照（%s）返回失败", (_name, events) => {
    const room = { ...validRoom, state: "match" };
    expect(
      decodeServerMessage(
        JSON.stringify({ type: "room_snapshot", room, events }),
      ),
    ).toEqual({ ok: false });
  });

  it.each(["match", "result"])("快照状态 %s 解码成功", (state) => {
    const room = { ...validRoom, state };
    expect(
      decodeServerMessage(JSON.stringify({ type: "room_snapshot", room })),
    ).toEqual({
      ok: true,
      message: { type: "room_snapshot", room: { ...validRoom, state } },
    });
  });

  it.each([
    ["建房成功缺凭据", '{"type":"room_joined"}'],
    ["建房成功凭据为空", '{"type":"room_joined","credential":""}'],
    ["建房成功凭据不是字符串", '{"type":"room_joined","credential":42}'],
    ["快照缺 room", '{"type":"room_snapshot"}'],
    ["快照 room 不是对象", '{"type":"room_snapshot","room":42}'],
    ["快照 room 是数组", '{"type":"room_snapshot","room":[]}'],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeServerMessage(text)).toEqual({ ok: false });
  });

  it("被移出消息解码成功，多余字段忽略", () => {
    expect(
      decodeServerMessage('{"type":"kicked","reason":"removed","extra":1}'),
    ).toEqual({
      ok: true,
      message: { type: "kicked", reason: "removed" },
    });
    expect(
      decodeServerMessage('{"type":"kicked","reason":"replaced"}'),
    ).toEqual({
      ok: true,
      message: { type: "kicked", reason: "replaced" },
    });
  });

  it.each([
    ["被移出缺 reason", '{"type":"kicked"}'],
    ["被移出 reason 是数字", '{"type":"kicked","reason":1}'],
    ["被移出 reason 未知", '{"type":"kicked","reason":"expired"}'],
  ])("被移出非法输入（%s）返回失败", (_name, text) => {
    expect(decodeServerMessage(text)).toEqual({ ok: false });
  });

  it.each([
    ["缺房间码", { ...validRoom, roomCode: undefined }],
    ["房间码不是字符串", { ...validRoom, roomCode: 42 }],
    ["状态未知", { ...validRoom, state: "waiting" }],
    ["状态不是字符串", { ...validRoom, state: 42 }],
    ["缺房主", { ...validRoom, hostPlayerId: undefined }],
    ["座位不是数组", { ...validRoom, seats: "nope" }],
    ["座位不是对象", { ...validRoom, seats: [42] }],
    [
      "座位缺 isAi",
      { ...validRoom, seats: [{ playerId: "p1", nickname: "阿明" }] },
    ],
    [
      "座位 isAi 不是布尔",
      {
        ...validRoom,
        seats: [{ playerId: "p1", nickname: "阿明", isAi: "no" }],
      },
    ],
    [
      "座位缺 connected",
      {
        ...validRoom,
        seats: [{ playerId: "p1", nickname: "阿明", isAi: false }],
      },
    ],
    [
      "座位 connected 不是布尔",
      {
        ...validRoom,
        seats: [
          { playerId: "p1", nickname: "阿明", isAi: false, connected: 1 },
        ],
      },
    ],
    [
      "座位缺 takeover",
      {
        ...validRoom,
        seats: [
          { playerId: "p1", nickname: "阿明", isAi: false, connected: true },
        ],
      },
    ],
    [
      "座位 takeover 不是布尔",
      {
        ...validRoom,
        seats: [
          {
            playerId: "p1",
            nickname: "阿明",
            isAi: false,
            connected: true,
            takeover: "no",
          },
        ],
      },
    ],
    ["座位缺昵称", { ...validRoom, seats: [{ playerId: "p1", isAi: false }] }],
    ["缺房规", { ...validRoom, houseRules: undefined }],
    [
      "房规字段不是布尔",
      {
        ...validRoom,
        houseRules: { stacking: false, sevenZero: false, jumpIn: "no" },
      },
    ],
    ["缺 you", { ...validRoom, you: undefined }],
    ["you 缺 playerId", { ...validRoom, you: {} }],
  ])("非法快照（%s）返回失败", (_name, room) => {
    expect(
      decodeServerMessage(JSON.stringify({ type: "room_snapshot", room })),
    ).toEqual({ ok: false });
  });
});

// 快照的时间字段：与 room 平级，服务器每条快照都带；解码端对旧格式快照保持
// 兼容（字段缺失仍可解码），字段存在时严格校验
describe("快照的时间字段", () => {
  it("快照带 serverTime 和 turnDeadline 编码为 JSON 文本（与 room 平级）", () => {
    const room: RoomSnapshot = { ...validRoom } as unknown as RoomSnapshot;
    expect(
      encodeServerMessage({
        type: "room_snapshot",
        room,
        serverTime: 1_000,
        turnDeadline: 31_000,
      }),
    ).toBe(
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[{"playerId":"p1","nickname":"阿明","isAi":false,"connected":false,"takeover":false}],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"serverTime":1000,"turnDeadline":31000}',
    );
  });

  it("turnDeadline 为 null（不计时）时编码为 null", () => {
    const room: RoomSnapshot = { ...validRoom } as unknown as RoomSnapshot;
    expect(
      encodeServerMessage({
        type: "room_snapshot",
        room,
        serverTime: 1_000,
        turnDeadline: null,
      }),
    ).toContain(',"serverTime":1000,"turnDeadline":null}');
  });

  it("带 serverTime 和 turnDeadline 的快照解码成功，多余字段忽略", () => {
    expect(
      decodeServerMessage(
        '{"type":"room_snapshot","extra":1,"room":{"roomCode":"AB2D","state":"match","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"serverTime":500,"turnDeadline":30500}',
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "room_snapshot",
        room: {
          roomCode: "AB2D",
          state: "match",
          hostPlayerId: "p1",
          seats: [],
          houseRules: { stacking: false, sevenZero: false, jumpIn: false },
          you: { playerId: "p1" },
        },
        serverTime: 500,
        turnDeadline: 30500,
      },
    });
  });

  it("turnDeadline 为 null 的快照解码成功", () => {
    expect(
      decodeServerMessage(
        JSON.stringify({
          type: "room_snapshot",
          room: validRoom,
          serverTime: 500,
          turnDeadline: null,
        }),
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "room_snapshot",
        room: { ...validRoom },
        serverTime: 500,
        turnDeadline: null,
      },
    });
  });

  it("两个时间字段都缺失时解码成功（旧格式快照保持兼容）", () => {
    expect(
      decodeServerMessage(
        JSON.stringify({ type: "room_snapshot", room: validRoom }),
      ),
    ).toEqual({
      ok: true,
      message: { type: "room_snapshot", room: { ...validRoom } },
    });
  });

  it.each([
    [
      "serverTime 是字符串",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"serverTime":"500"}',
    ],
    [
      "serverTime 超出有限范围（1e999）",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"serverTime":1e999}',
    ],
    [
      "turnDeadline 是字符串",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"serverTime":500,"turnDeadline":"30500"}',
    ],
    [
      "turnDeadline 是对象",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"turnDeadline":{"at":30500}}',
    ],
    [
      "turnDeadline 超出有限范围（1e999）",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"turnDeadline":1e999}',
    ],
    [
      "windowDeadline 是字符串",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"serverTime":500,"windowDeadline":"3000"}',
    ],
    [
      "windowDeadline 是对象",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"windowDeadline":{"at":3000}}',
    ],
    [
      "windowDeadline 超出有限范围（1e999）",
      '{"type":"room_snapshot","room":{"roomCode":"AB2D","state":"lobby","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}},"windowDeadline":1e999}',
    ],
  ])("非法时间字段（%s）返回失败", (_name, text) => {
    expect(decodeServerMessage(text)).toEqual({ ok: false });
  });

  it("快照带 windowDeadline（响应窗口截止时间）编码为 JSON 文本", () => {
    const room: RoomSnapshot = { ...validRoom } as unknown as RoomSnapshot;
    expect(
      encodeServerMessage({
        type: "room_snapshot",
        room,
        serverTime: 1_000,
        turnDeadline: null,
        windowDeadline: 3_000,
      }),
    ).toContain(
      ',"serverTime":1000,"turnDeadline":null,"windowDeadline":3000}',
    );
  });

  it("windowDeadline 为 null（没有响应窗口）时编码为 null", () => {
    const room: RoomSnapshot = { ...validRoom } as unknown as RoomSnapshot;
    expect(
      encodeServerMessage({
        type: "room_snapshot",
        room,
        serverTime: 1_000,
        turnDeadline: null,
        windowDeadline: null,
      }),
    ).toContain(',"turnDeadline":null,"windowDeadline":null}');
  });

  it("带 windowDeadline 的快照解码成功（数字与 null 都行）", () => {
    const roomJson =
      '{"roomCode":"AB2D","state":"match","hostPlayerId":"p1","seats":[],"houseRules":{"stacking":false,"sevenZero":false,"jumpIn":false},"you":{"playerId":"p1"}}';
    expect(
      decodeServerMessage(
        `{"type":"room_snapshot","room":${roomJson},"serverTime":500,"turnDeadline":30500,"windowDeadline":3500}`,
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "room_snapshot",
        room: {
          roomCode: "AB2D",
          state: "match",
          hostPlayerId: "p1",
          seats: [],
          houseRules: { stacking: false, sevenZero: false, jumpIn: false },
          you: { playerId: "p1" },
        },
        serverTime: 500,
        turnDeadline: 30500,
        windowDeadline: 3500,
      },
    });
    expect(
      decodeServerMessage(
        `{"type":"room_snapshot","room":${roomJson},"windowDeadline":null}`,
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "room_snapshot",
        room: {
          roomCode: "AB2D",
          state: "match",
          hostPlayerId: "p1",
          seats: [],
          houseRules: { stacking: false, sevenZero: false, jumpIn: false },
          you: { playerId: "p1" },
        },
        windowDeadline: null,
      },
    });
  });

  it("只有旧格式时间字段的快照（缺 windowDeadline）解码成功", () => {
    expect(
      decodeServerMessage(
        JSON.stringify({
          type: "room_snapshot",
          room: validRoom,
          serverTime: 500,
          turnDeadline: 30500,
        }),
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "room_snapshot",
        room: { ...validRoom },
        serverTime: 500,
        turnDeadline: 30500,
      },
    });
  });
});

// 房规开关消息：仅房主、仅大厅；三个开关都必须是布尔值
describe("设置房规消息", () => {
  it("编码为 JSON 文本", () => {
    expect(
      encodeClientMessage({
        type: "set_house_rules",
        houseRules: { stacking: true, sevenZero: false, jumpIn: true },
      }),
    ).toBe(
      '{"type":"set_house_rules","houseRules":{"stacking":true,"sevenZero":false,"jumpIn":true}}',
    );
  });

  it("合法消息解码成功，多余字段忽略", () => {
    expect(
      decodeClientMessage(
        '{"type":"set_house_rules","extra":1,"houseRules":{"stacking":true,"sevenZero":true,"jumpIn":false,"extra":2}}',
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "set_house_rules",
        houseRules: { stacking: true, sevenZero: true, jumpIn: false },
      },
    });
  });

  it.each([
    ["缺 houseRules", '{"type":"set_house_rules"}'],
    [
      "houseRules 是数组",
      '{"type":"set_house_rules","houseRules":[true,false,false]}',
    ],
    [
      "缺 stacking",
      '{"type":"set_house_rules","houseRules":{"sevenZero":false,"jumpIn":false}}',
    ],
    [
      "stacking 不是布尔",
      '{"type":"set_house_rules","houseRules":{"stacking":1,"sevenZero":false,"jumpIn":false}}',
    ],
    [
      "缺 sevenZero",
      '{"type":"set_house_rules","houseRules":{"stacking":true,"jumpIn":false}}',
    ],
    [
      "缺 jumpIn",
      '{"type":"set_house_rules","houseRules":{"stacking":true,"sevenZero":false}}',
    ],
  ])("非法输入（%s）返回失败且不抛异常", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });
});
